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
vi.mock('@/lib/creation-totals', () => ({
  attachCreationTotal: vi.fn(async () => undefined),
}));
vi.mock('@/lib/pipeline-posts', () => ({
  createPipelinePost: vi.fn(),
  listPipelinePosts: vi.fn(),
}));

import { GET, POST } from '../route';
import { pipelineCaller } from '@/lib/pipeline-caller';
import { createPipelinePost, listPipelinePosts } from '@/lib/pipeline-posts';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { attachCreationTotal } from '@/lib/creation-totals';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const AUTH = { userId: 'user-1', accessToken: 'pe_test_key', isApiKey: true, keyId: 'key-1' };
const CALLER = { userId: 'user-1', isApiKey: true, keyId: 'key-1', grants: [], legacyScopes: null };
const POST_ROW = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'Morning routine',
  description: 'Morning copy',
  pipelineStatus: 'prompt',
  pipelineError: null,
  script: null,
  rejectedReason: null,
  slotAt: null,
  status: 'pending',
  personaId: PERSONA_ID,
  personaName: 'Ana',
  providers: [],
  createdByKeyId: 'key-1',
  createdByKeyName: 'Agente',
  lastMovedByKeyName: null,
  mediaUrl: null,
};

function mockAuth(auth: unknown = AUTH, error: unknown = null): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error } as never);
}

function mockCallerOk(): void {
  vi.mocked(pipelineCaller).mockResolvedValue({ ok: true, value: CALLER } as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
}

describe('GET /api/pipeline/posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
    mockCallerOk();
  });

  it('returns 401 when authentication fails and never touches the database', async () => {
    const authError = NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
    mockAuth(null, authError);

    const response = await GET(new Request('https://example.com/api/pipeline/posts'));

    expect(response.status).toBe(401);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(pipelineCaller).not.toHaveBeenCalled();
  });

  it('returns the rate-limit response without listing posts', async () => {
    const { applyRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }),
    );

    const response = await GET(new Request('https://example.com/api/pipeline/posts'));

    expect(response.status).toBe(429);
    expect(listPipelinePosts).not.toHaveBeenCalled();
  });

  it('returns posts with the truncation flag and no filter when the query is bare', async () => {
    vi.mocked(listPipelinePosts).mockResolvedValue({ ok: true, value: { posts: [POST_ROW], truncated: false } } as never);

    const response = await GET(new Request('https://example.com/api/pipeline/posts'));

    expect(response.status).toBe(200);
    expect(listPipelinePosts).toHaveBeenCalledWith(expect.anything(), CALLER, {
      personaId: undefined,
      provider: undefined,
    });
    expect(await response.json()).toEqual({ success: true, posts: [POST_ROW], truncated: false });
  });

  it('passes the personaId and provider filters through to the list', async () => {
    vi.mocked(listPipelinePosts).mockResolvedValue({ ok: true, value: { posts: [], truncated: true } } as never);

    const response = await GET(
      new Request(`https://example.com/api/pipeline/posts?personaId=${PERSONA_ID}&provider=youtube`),
    );

    expect(response.status).toBe(200);
    expect(listPipelinePosts).toHaveBeenCalledWith(expect.anything(), CALLER, {
      personaId: PERSONA_ID,
      provider: 'youtube',
    });
    expect(await response.json()).toEqual({ success: true, posts: [], truncated: true });
  });

  it('answers 400 on a non-UUID personaId before listing', async () => {
    const response = await GET(new Request('https://example.com/api/pipeline/posts?personaId=not-a-uuid'));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'personaId must be a persona id.' });
    expect(listPipelinePosts).not.toHaveBeenCalled();
  });

  it('maps a missing-scope list failure to 403 with the persona and scope', async () => {
    vi.mocked(listPipelinePosts).mockResolvedValue({
      ok: false,
      failure: {
        status: 403,
        error: 'Persona Ana is missing the approve scope.',
        code: 'missing_scope',
        personaId: PERSONA_ID,
        scope: 'approve',
      },
    } as never);

    const response = await GET(new Request('https://example.com/api/pipeline/posts'));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: 'Persona Ana is missing the approve scope.',
      code: 'missing_scope',
      personaId: PERSONA_ID,
      scope: 'approve',
    });
  });

  it('maps a fail-closed caller failure to 403 without listing', async () => {
    vi.mocked(pipelineCaller).mockResolvedValue({
      ok: false,
      failure: { status: 403, error: 'API key has no persona permissions.' },
    } as never);

    const response = await GET(new Request('https://example.com/api/pipeline/posts'));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, error: 'API key has no persona permissions.' });
    expect(listPipelinePosts).not.toHaveBeenCalled();
  });
});

describe('POST /api/pipeline/posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
    mockCallerOk();
  });

  function postRequest(body: unknown): Request {
    return new Request('https://example.com/api/pipeline/posts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  it('returns 401 when authentication fails and never creates a post', async () => {
    const authError = NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
    mockAuth(null, authError);

    const response = await POST(postRequest({ personaId: PERSONA_ID, title: 'Morning routine', description: 'Morning copy' }));

    expect(response.status).toBe(401);
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it('creates the post and answers 201 with it', async () => {
    vi.mocked(createPipelinePost).mockResolvedValue({ ok: true, value: POST_ROW } as never);

    const response = await POST(postRequest({ personaId: PERSONA_ID, title: 'Morning routine', description: 'Morning copy' }));

    expect(response.status).toBe(201);
    expect(createPipelinePost).toHaveBeenCalledWith(expect.anything(), CALLER, {
      personaId: PERSONA_ID,
      title: 'Morning routine',
      description: 'Morning copy',
      pinterestBoardId: null,
    });
    expect(await response.json()).toEqual({ success: true, post: POST_ROW });
    expect(attachCreationTotal).toHaveBeenCalledWith(
      response,
      expect.anything(),
      'scheduled_posts',
      'posts_total',
      'user-1',
      1,
    );
  });

  it('answers 400 when the body is not JSON', async () => {
    const response = await POST(postRequest('not json'));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Body must be valid JSON.' });
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it.each([
    ['an array', ['x']],
    ['a string', '"hello"'],
    ['a number', 42],
  ])('answers 400 when the body is %s', async (_label, body) => {
    const response = await POST(postRequest(body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'Body must be a JSON object.' });
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', {}],
    ['not a string', { personaId: 42, title: 'Morning routine' }],
    ['not a UUID', { personaId: 'not-a-uuid', title: 'Morning routine' }],
  ])('answers 400 when personaId is %s', async (_label, body) => {
    const response = await POST(postRequest(body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'personaId must be a persona id.' });
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it('answers 400 when title is missing or not a string', async () => {
    for (const body of [{ personaId: PERSONA_ID }, { personaId: PERSONA_ID, title: 42 }]) {
      const response = await POST(postRequest(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ success: false, error: 'title is required.' });
    }
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', { personaId: PERSONA_ID, title: 'Morning routine' }],
    ['blank', { personaId: PERSONA_ID, title: 'Morning routine', description: '   ' }],
    ['not a string', { personaId: PERSONA_ID, title: 'Morning routine', description: 42 }],
  ])('answers 400 when description is %s', async (_label, body) => {
    const response = await POST(postRequest(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'description is required.' });
    expect(createPipelinePost).not.toHaveBeenCalled();
  });

  it('maps a create failure to its status and error', async () => {
    vi.mocked(createPipelinePost).mockResolvedValue({
      ok: false,
      failure: { status: 403, error: 'Persona Ana is missing the scripts:create scope.', code: 'missing_scope', personaId: PERSONA_ID, scope: 'scripts:create' },
    } as never);

    const response = await POST(postRequest({ personaId: PERSONA_ID, title: 'Morning routine', description: 'Morning copy' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: 'Persona Ana is missing the scripts:create scope.',
      code: 'missing_scope',
      personaId: PERSONA_ID,
      scope: 'scripts:create',
    });
  });

  it('answers 400 when pinterestBoardId is not text', async () => {
    const response = await POST(postRequest({
      personaId: PERSONA_ID,
      title: 'Morning routine',
      description: 'Morning copy',
      pinterestBoardId: 42,
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ success: false, error: 'pinterestBoardId must be text.' });
    expect(createPipelinePost).not.toHaveBeenCalled();
  });
});
