import type { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, type FakeSupabase } from '@/lib/__tests__/fake-supabase';
import { VIDEO_SCRIPT_LIST_LIMIT } from '@/lib/contracts/video-scripts';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/video-scripts/verify-sources', () => ({ verifySources: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { verifySources } from '@/lib/video-scripts/verify-sources';
import { GET, POST } from '../route';
import { GET as GET_ONE } from '../[id]/route';
import { POST as REVIEW } from '../[id]/review/route';
import { POST as RELEASE } from '../[id]/release/route';
import { POST as CLAIM } from '../claim/route';

const USER = '11111111-1111-4111-8111-111111111111';
const PERSONA = '22222222-2222-4222-8222-222222222222';
const OTHER_PERSONA = '44444444-4444-4444-8444-444444444444';
const SCRIPT = '33333333-3333-4333-8333-333333333333';
const VERSION = '55555555-5555-4555-8555-555555555555';
const SCENE = { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight', framing: 'waist_up' };
const SOURCES = [{ url: 'https://example.com/study', title: 'Sleep study', excerpt: 'adults who slept seven hours reported' }];
const VERIFIED_AT = new Date(Date.now() - 60_000).toISOString();

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: SCRIPT,
    persona_id: PERSONA,
    prompt_version_id: null,
    title: 'Morning routine',
    hook: 'Nobody tells you this',
    body: 'Scene 1: kitchen.',
    scene: SCENE,
    sources: SOURCES,
    sources_verified_at: VERIFIED_AT,
    status: 'draft',
    review_note: null,
    created_at: '2026-11-29T00:00:00.000Z',
    reviewed_at: null,
    claimed_at: null,
    ...overrides,
  };
}

function signIn(overrides: Record<string, unknown> = {}): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER, accessToken: 'session', ...overrides },
    error: null,
  });
}

function signInScoped(personaIds: string[]): void {
  signIn({ isApiKey: true, personaIds });
}

function useSupabase(options: Parameters<typeof fakeSupabase>[0]): FakeSupabase {
  const fake = fakeSupabase(options);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(fake.client as unknown as ReturnType<typeof createSupabaseServiceClient>);
  return fake;
}

function request(path: string, method: string, body?: unknown): Request {
  return new Request(`http://localhost:3434${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

const NEW_SCRIPT = {
  personaId: PERSONA,
  title: 'Morning routine',
  hook: 'Nobody tells you this',
  body: 'Scene 1: kitchen.',
  scene: SCENE,
  sources: SOURCES,
};

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  vi.mocked(verifySources).mockResolvedValue({ ok: true });
});

describe('POST /api/scripts', () => {
  it('returns the unauthenticated response untouched', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) as unknown as NextResponse,
    });
    const fake = useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(401);
    expect(fake.queries).toHaveLength(0);
  });

  it('saves a draft for an owned persona with the caller as owner', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], video_scripts: [{ data: row(), error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(201);
    expect(await json(response)).toMatchObject({
      success: true,
      script: { id: SCRIPT, status: 'draft', scene: SCENE, promptVersionId: null, sources: SOURCES, sourcesVerifiedAt: VERIFIED_AT },
    });
    expect(verifySources).toHaveBeenCalledWith(SOURCES);
    const insert = fake.queries.find((query) => query.table === 'video_scripts')?.calls.find((call) => call[0] === 'insert');
    expect(insert?.[1]).toEqual({
      user_id: USER,
      persona_id: PERSONA,
      prompt_version_id: null,
      title: NEW_SCRIPT.title,
      hook: NEW_SCRIPT.hook,
      body: NEW_SCRIPT.body,
      scene: SCENE,
      sources: SOURCES,
      sources_verified_at: expect.any(String),
    });
  });

  it('refuses a script without sources before any read', async () => {
    const fake = useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, sources: [] }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field: 'sources' });
    expect(fake.queries).toHaveLength(0);
    expect(verifySources).not.toHaveBeenCalled();
  });

  it('refuses a source that is not https', async () => {
    useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, sources: [{ ...SOURCES[0], url: 'http://example.com/a' }] }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field: 'sources.0.url' });
  });

  it('refuses a source URL with a user name', async () => {
    useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, sources: [{ ...SOURCES[0], url: 'https://me:pw@example.com/a' }] }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field: 'sources.0.url' });
  });

  it('saves nothing and logs when a source excerpt is not on its page', async () => {
    vi.mocked(verifySources).mockResolvedValue({ ok: false, index: 0, reason: 'excerpt_not_found' });
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({
      code: 'SCRIPT_SOURCE_UNVERIFIED',
      field: 'sources.0',
      error: 'sources.0: the excerpt is not on the page word for word.',
    });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('[api/scripts] a script source failed verification', {
      field: 'sources.0',
      reason: 'excerpt_not_found',
    });
  });

  it('checks the persona before fetching any source', async () => {
    useSupabase({ results: { personas: [{ data: null, error: null }] } });
    await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(verifySources).not.toHaveBeenCalled();
  });

  it('refuses an unknown field before any read', async () => {
    const fake = useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, status: 'approved' }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ error: 'body: unknown field' });
    expect(fake.queries).toHaveLength(0);
  });

  it('refuses a scene that describes the person', async () => {
    useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, scene: { ...SCENE, pose: 'smiling with blue eyes' } }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field: 'scene.pose' });
  });

  it('refuses a persona outside the scope of the API key', async () => {
    signInScoped([OTHER_PERSONA]);
    const fake = useSupabase({});
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(403);
    expect(await json(response)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED' });
    expect(fake.queries).toHaveLength(0);
  });

  it('answers 404 for a persona of another user', async () => {
    const fake = useSupabase({ results: { personas: [{ data: null, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'PERSONA_NOT_FOUND' });
    expect(fake.queries.map((query) => query.table)).toEqual(['personas']);
  });

  it('answers 404 for a prompt version the caller cannot read, and saves nothing', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], prompt_versions: [{ data: null, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptVersionId: VERSION }));
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'PROMPT_NOT_FOUND', field: 'promptVersionId' });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
  });

  it('logs and answers 500 when the insert fails', async () => {
    const failure = { message: 'boom' };
    useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], video_scripts: [{ data: null, error: failure }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('500 Failed to process the script.'), failure, expect.any(Object));
  });
});

describe('GET /api/scripts', () => {
  it('reads only the personas of a scoped API key', async () => {
    signInScoped([PERSONA, 'not-a-uuid']);
    const fake = useSupabase({ results: { video_scripts: [{ data: [row()], error: null }] } });
    const response = await GET(request('/api/scripts', 'GET'));
    expect(response.status).toBe(200);
    expect(fake.queries[0]?.calls).toContainEqual(['in', 'persona_id', [PERSONA]]);
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'user_id', USER]);
  });

  it('filters by status and persona', async () => {
    const fake = useSupabase({ results: { video_scripts: [{ data: [], error: null }] } });
    await GET(request(`/api/scripts?status=approved&personaId=${PERSONA}`, 'GET'));
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'status', 'approved']);
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'persona_id', PERSONA]);
  });

  it('refuses an unknown query parameter', async () => {
    useSupabase({});
    const response = await GET(request('/api/scripts?state=draft', 'GET'));
    expect(response.status).toBe(400);
  });

  it('caps the list and reports truncation', async () => {
    const rows = Array.from({ length: VIDEO_SCRIPT_LIST_LIMIT + 1 }, () => row());
    const fake = useSupabase({ results: { video_scripts: [{ data: rows, error: null }] } });
    const body = await json(await GET(request('/api/scripts', 'GET')));
    expect(body.scripts).toHaveLength(VIDEO_SCRIPT_LIST_LIMIT);
    expect(body.truncated).toBe(true);
    expect(fake.queries[0]?.calls).toContainEqual(['limit', VIDEO_SCRIPT_LIST_LIMIT + 1]);
  });

  it('skips and logs an unreadable row', async () => {
    useSupabase({ results: { video_scripts: [{ data: [row(), row({ status: 'unknown' })], error: null }] } });
    const body = await json(await GET(request('/api/scripts', 'GET')));
    expect(body.scripts).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith('[api/scripts] skipped an unreadable script row', expect.any(Error));
  });
});

describe('GET /api/scripts/[id]', () => {
  it('renders the image prompt from the persona card copied at approval', async () => {
    const card = { version: 3, identity: { description: 'green eyes; square jaw.' } };
    useSupabase({ results: { video_scripts: [{ data: row({ status: 'approved', persona_card: card }), error: null }] } });
    const body = await json(await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT)));
    const script = body.script as Record<string, unknown>;
    expect(script.imagePrompt).toContain('green eyes; square jaw.');
    expect(script.imagePrompt).toContain('white linen shirt');
    expect(script).not.toHaveProperty('persona_card');
  });

  it('has no image prompt before approval', async () => {
    useSupabase({ results: { video_scripts: [{ data: row({ persona_card: null }), error: null }] } });
    const body = await json(await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT)));
    expect((body.script as Record<string, unknown>).imagePrompt).toBeNull();
  });

  it('hides a script of a persona outside the API key scope', async () => {
    signInScoped([OTHER_PERSONA]);
    useSupabase({ results: { video_scripts: [{ data: row({ persona_card: null }), error: null }] } });
    const response = await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT));
    expect(response.status).toBe(404);
  });

  it('answers 404 for a malformed id without reading', async () => {
    const fake = useSupabase({});
    const response = await GET_ONE(request('/api/scripts/%E0%A4%A', 'GET'), params('%E0%A4%A'));
    expect(response.status).toBe(404);
    expect(fake.queries).toHaveLength(0);
  });
});

describe('POST /api/scripts/[id]/review', () => {
  it('approves through review_video_script', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row(), error: null }] },
      rpc: { review_video_script: { data: [row({ status: 'approved' })], error: null } },
    });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'approve' }), params(SCRIPT));
    expect(response.status).toBe(200);
    expect(fake.rpcCalls[0]).toEqual({
      fn: 'review_video_script',
      args: { p_user_id: USER, p_script_id: SCRIPT, p_decision: 'approve', p_note: null },
    });
  });

  it.each([
    ['an API key in approval mode', { isApiKey: true, approvalMode: 'approval', personaIds: null }],
    ['an OAuth MCP connection', { isOAuth: true }],
  ])('refuses an approval from %s without calling the function', async (_label, auth) => {
    signIn(auth);
    const fake = useSupabase({ results: { video_scripts: [{ data: row(), error: null }] } });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'approve' }), params(SCRIPT));
    expect(response.status).toBe(403);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_APPROVAL_OWNER_ONLY', field: 'decision' });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('lets an API key in yolo mode approve', async () => {
    signIn({ isApiKey: true, approvalMode: 'yolo', personaIds: null });
    const fake = useSupabase({
      results: { video_scripts: [{ data: row(), error: null }] },
      rpc: { review_video_script: { data: [row({ status: 'approved' })], error: null } },
    });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'approve' }), params(SCRIPT));
    expect(response.status).toBe(200);
    expect(fake.rpcCalls[0]?.args).toMatchObject({ p_decision: 'approve' });
  });

  it('lets an API key in approval mode reject', async () => {
    signIn({ isApiKey: true, approvalMode: 'approval', personaIds: null });
    const fake = useSupabase({
      results: { video_scripts: [{ data: row(), error: null }] },
      rpc: { review_video_script: { data: [row({ status: 'rejected', review_note: 'no source for the claim' })], error: null } },
    });
    const response = await REVIEW(
      request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'reject', note: 'no source for the claim' }),
      params(SCRIPT),
    );
    expect(response.status).toBe(200);
    expect(fake.rpcCalls[0]?.args).toMatchObject({ p_decision: 'reject' });
  });

  it.each([
    ['no sources', { sources: [] }],
    ['sources that were never verified', { sources_verified_at: null }],
  ])('refuses to approve a script with %s', async (_label, overrides) => {
    const fake = useSupabase({ results: { video_scripts: [{ data: row(overrides), error: null }] } });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'approve' }), params(SCRIPT));
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_SOURCES_MISSING' });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('answers 409 when the script left the reviewable states', async () => {
    useSupabase({
      results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }] },
      rpc: { review_video_script: { data: [], error: null } },
    });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'reject', note: 'no' }), params(SCRIPT));
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_STATE_CONFLICT' });
  });

  it('answers 404 for an unknown script without calling the function', async () => {
    const fake = useSupabase({ results: { video_scripts: [{ data: null, error: null }] } });
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'approve' }), params(SCRIPT));
    expect(response.status).toBe(404);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('refuses an unknown decision', async () => {
    useSupabase({});
    const response = await REVIEW(request(`/api/scripts/${SCRIPT}/review`, 'POST', { decision: 'publish' }), params(SCRIPT));
    expect(response.status).toBe(400);
  });
});

describe('POST /api/scripts/[id]/release', () => {
  it('puts an in-production script back to approved with the note', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }, { data: [row({ status: 'approved', review_note: 'wrong persona' })], error: null }] },
    });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', { note: 'wrong persona' }), params(SCRIPT));
    expect(response.status).toBe(200);
    const update = fake.queries[1]?.calls;
    expect(update).toContainEqual(['update', { status: 'approved', claimed_at: null, review_note: 'wrong persona' }]);
    expect(update).toContainEqual(['eq', 'status', 'in_production']);
  });

  it('puts an in-production script back to approved without a note', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }, { data: [row({ status: 'approved' })], error: null }] },
    });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', {}), params(SCRIPT));
    expect(response.status).toBe(200);
    expect(fake.queries[1]?.calls).toContainEqual(['update', { status: 'approved', claimed_at: null }]);
  });

  it('answers 409 when the script is not in production', async () => {
    useSupabase({ results: { video_scripts: [{ data: row({ status: 'approved' }), error: null }, { data: [], error: null }] } });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', {}), params(SCRIPT));
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: 'The script is approved, so this change is not allowed.' });
  });
});

describe('POST /api/scripts/claim', () => {
  it('claims among every persona of an unscoped caller', async () => {
    const fake = useSupabase({ rpc: { claim_next_video_script: { data: [row({ status: 'in_production' })], error: null } } });
    const body = await json(await CLAIM(request('/api/scripts/claim', 'POST')));
    expect(fake.rpcCalls[0]?.args).toEqual({ p_user_id: USER, p_persona_ids: null });
    expect(body.script).toMatchObject({ id: SCRIPT, status: 'in_production', imagePrompt: null });
  });

  it('limits a scoped API key to its personas', async () => {
    signInScoped([PERSONA]);
    const fake = useSupabase({ rpc: { claim_next_video_script: { data: [], error: null } } });
    const body = await json(await CLAIM(request('/api/scripts/claim', 'POST', {})));
    expect(fake.rpcCalls[0]?.args).toEqual({ p_user_id: USER, p_persona_ids: [PERSONA] });
    expect(body).toEqual({ success: true, script: null });
  });

  it('refuses a persona outside the scope before claiming', async () => {
    signInScoped([PERSONA]);
    const fake = useSupabase({});
    const response = await CLAIM(request('/api/scripts/claim', 'POST', { personaId: OTHER_PERSONA }));
    expect(response.status).toBe(403);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('logs and answers 500 when the claim fails', async () => {
    useSupabase({ rpc: { claim_next_video_script: { data: null, error: { message: 'down' } } } });
    const response = await CLAIM(request('/api/scripts/claim', 'POST', { personaId: PERSONA }));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('500 Failed to process the script.'), { message: 'down' }, expect.any(Object));
  });
});
