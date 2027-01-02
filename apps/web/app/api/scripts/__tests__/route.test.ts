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
import { DELETE as DELETE_ONE, GET as GET_ONE } from '../[id]/route';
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
    status: 'ready',
    release_note: null,
    created_at: '2026-11-29T00:00:00.000Z',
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

function signInApiKey(): void {
  signIn({ isApiKey: true, keyId: 'key-1' });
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

  it('saves a ready script for an owned persona with the caller as owner', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], video_scripts: [{ data: row(), error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(201);
    expect(await json(response)).toMatchObject({
      success: true,
      script: { id: SCRIPT, status: 'ready', scene: SCENE, promptVersionId: null, sources: SOURCES, sourcesVerifiedAt: VERIFIED_AT },
    });
    expect(verifySources).toHaveBeenCalledWith(SOURCES);
    const insert = fake.queries.find((query) => query.table === 'video_scripts')?.calls.find((call) => call[0] === 'insert');
    expect(insert?.[1]).toEqual({
      user_id: USER,
      persona_id: PERSONA,
      prompt_version_id: null,
      prompt_ref: null,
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
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, status: 'ready' }));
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

  it('saves a script for any persona of the owner with an API key', async () => {
    signInApiKey();
    useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], video_scripts: [{ data: row(), error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(201);
  });

  it('answers 404 for a persona of another user', async () => {
    const fake = useSupabase({ results: { personas: [{ data: null, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'PERSONA_NOT_FOUND' });
    expect(fake.queries.map((query) => query.table)).toEqual(['personas']);
  });

  it('accepts a canonical promptRef without reading prompt_versions and stores it', async () => {
    const promptRef = 'local:my-skill@sha256:0000000000000000000000000000000000000000000000000000000000000000';
    const fake = useSupabase({
      results: {
        personas: [{ data: { id: PERSONA }, error: null }],
        video_scripts: [{ data: row({ prompt_ref: promptRef }), error: null }],
      },
    });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptRef }));
    expect(response.status).toBe(201);
    expect(fake.queries.some((query) => query.table === 'prompt_versions')).toBe(false);
    const insert = fake.queries.find((query) => query.table === 'video_scripts')?.calls.find((call) => call[0] === 'insert');
    expect(insert?.[1]).toMatchObject({ prompt_version_id: null, prompt_ref: promptRef });
    expect(await json(response)).toMatchObject({ script: { promptRef } });
  });

  it('stores a legacy promptVersionId as a legacy prompt_ref on the script', async () => {
    const legacyRef = `legacy:${VERSION}`;
    const fake = useSupabase({
      results: {
        personas: [{ data: { id: PERSONA }, error: null }],
        prompt_versions: [{ data: { id: VERSION, source: 'official', owner_id: null, prompt_id: null }, error: null }],
        video_scripts: [{ data: row({ prompt_version_id: VERSION, prompt_ref: legacyRef }), error: null }],
      },
    });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptVersionId: VERSION }));
    expect(response.status).toBe(201);
    const insert = fake.queries.find((query) => query.table === 'video_scripts')?.calls.find((call) => call[0] === 'insert');
    expect(insert?.[1]).toMatchObject({ prompt_version_id: VERSION, prompt_ref: legacyRef });
  });

  it('refuses a script that sends promptVersionId and promptRef together', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', {
      ...NEW_SCRIPT,
      promptVersionId: VERSION,
      promptRef: 'local:my-skill@sha256:0000000000000000000000000000000000000000000000000000000000000000',
    }));
    expect(response.status).toBe(400);
    expect(await json(response)).toMatchObject({ field: 'promptRef' });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
  });

  it('refuses an official promptRef that does not match the bundled manifest', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }] } });
    const unknown = await POST(request('/api/scripts', 'POST', {
      ...NEW_SCRIPT,
      promptRef: `official:not-a-skill@sha256:${'a'.repeat(64)}`,
    }));
    expect(unknown.status).toBe(400);
    expect(await json(unknown)).toMatchObject({ field: 'promptRef' });
    useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }] } });
    const mismatch = await POST(request('/api/scripts', 'POST', {
      ...NEW_SCRIPT,
      promptRef: `official:post-engineer-publish@sha256:${'0'.repeat(64)}`,
    }));
    expect(mismatch.status).toBe(400);
    expect(await json(mismatch)).toMatchObject({ field: 'promptRef' });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
  });

  it('checks ownership of a legacy promptRef UUID and saves nothing when it is not readable', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], prompt_versions: [{ data: null, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptRef: `legacy:${VERSION}` }));
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'PROMPT_NOT_FOUND', field: 'promptRef' });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
  });

  it('answers 404 for a prompt version the caller cannot read, and saves nothing', async () => {
    const fake = useSupabase({ results: { personas: [{ data: { id: PERSONA }, error: null }], prompt_versions: [{ data: null, error: null }] } });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptVersionId: VERSION }));
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'PROMPT_NOT_FOUND', field: 'promptVersionId' });
    expect(fake.queries.some((query) => query.table === 'video_scripts')).toBe(false);
  });

  it('answers 500 when the prompt version lookup fails', async () => {
    useSupabase({
      results: {
        personas: [{ data: { id: PERSONA }, error: null }],
        prompt_versions: [{ data: null, error: { message: 'down' } }],
      },
    });
    const response = await POST(request('/api/scripts', 'POST', { ...NEW_SCRIPT, promptVersionId: VERSION }));
    expect(response.status).toBe(500);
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
  it('reads scripts of every persona of the owner for an API key', async () => {
    signInApiKey();
    const fake = useSupabase({ results: { video_scripts: [{ data: [row()], error: null }] } });
    const response = await GET(request('/api/scripts', 'GET'));
    expect(response.status).toBe(200);
    expect(fake.queries[0]?.calls.some((call) => call[0] === 'in' && call[1] === 'persona_id')).toBe(false);
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'user_id', USER]);
  });

  it('filters by status and persona', async () => {
    const fake = useSupabase({ results: { video_scripts: [{ data: [], error: null }] } });
    await GET(request(`/api/scripts?status=ready&personaId=${PERSONA}`, 'GET'));
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'status', 'ready']);
    expect(fake.queries[0]?.calls).toContainEqual(['eq', 'persona_id', PERSONA]);
  });

  it('refuses an unknown query parameter', async () => {
    useSupabase({});
    const response = await GET(request('/api/scripts?state=ready', 'GET'));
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
  it('renders the image prompt from the persona card copied at claim', async () => {
    const card = { version: 3, identity: { description: 'green eyes; square jaw.' } };
    useSupabase({ results: { video_scripts: [{ data: row({ status: 'ready', persona_card: card }), error: null }] } });
    const body = await json(await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT)));
    const script = body.script as Record<string, unknown>;
    expect(script.imagePrompt).toContain('green eyes; square jaw.');
    expect(script.imagePrompt).toContain('white linen shirt');
    expect(script).not.toHaveProperty('persona_card');
  });

  it('has no image prompt before the claim', async () => {
    useSupabase({ results: { video_scripts: [{ data: row({ persona_card: null }), error: null }] } });
    const body = await json(await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT)));
    expect((body.script as Record<string, unknown>).imagePrompt).toBeNull();
  });

  it('returns a script of any persona of the owner to an API key', async () => {
    signInApiKey();
    useSupabase({ results: { video_scripts: [{ data: row({ persona_card: null }), error: null }] } });
    const response = await GET_ONE(request(`/api/scripts/${SCRIPT}`, 'GET'), params(SCRIPT));
    expect(response.status).toBe(200);
  });

  it('answers 404 for a malformed id without reading', async () => {
    const fake = useSupabase({});
    const response = await GET_ONE(request('/api/scripts/%E0%A4%A', 'GET'), params('%E0%A4%A'));
    expect(response.status).toBe(404);
    expect(fake.queries).toHaveLength(0);
  });
});

describe('POST /api/scripts/[id]/release', () => {
  it('puts an in-production script back to ready with the note', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }, { data: [row({ status: 'ready', release_note: 'wrong persona' })], error: null }] },
    });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', { note: 'wrong persona' }), params(SCRIPT));
    expect(response.status).toBe(200);
    const update = fake.queries[1]?.calls;
    expect(update).toContainEqual(['update', { status: 'ready', claimed_at: null, release_note: 'wrong persona' }]);
    expect(update).toContainEqual(['eq', 'status', 'in_production']);
  });

  it('puts an in-production script back to ready without a note', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }, { data: [row({ status: 'ready' })], error: null }] },
    });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', {}), params(SCRIPT));
    expect(response.status).toBe(200);
    expect(fake.queries[1]?.calls).toContainEqual(['update', { status: 'ready', claimed_at: null }]);
  });

  it('answers 409 when the script is not in production', async () => {
    useSupabase({ results: { video_scripts: [{ data: row({ status: 'ready' }), error: null }, { data: [], error: null }] } });
    const response = await RELEASE(request(`/api/scripts/${SCRIPT}/release`, 'POST', {}), params(SCRIPT));
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: 'The script is ready, so this change is not allowed.' });
  });
});

describe('POST /api/scripts/claim', () => {
  it('claims among every persona of the caller', async () => {
    const fake = useSupabase({ rpc: { claim_next_video_script: { data: [row({ status: 'in_production' })], error: null } } });
    const body = await json(await CLAIM(request('/api/scripts/claim', 'POST')));
    expect(fake.rpcCalls[0]?.args).toEqual({ p_user_id: USER, p_persona_ids: null });
    expect(body.script).toMatchObject({ id: SCRIPT, status: 'in_production', imagePrompt: null });
  });

  it('claims among every persona of the owner for an API key', async () => {
    signInApiKey();
    const fake = useSupabase({ rpc: { claim_next_video_script: { data: [], error: null } } });
    const body = await json(await CLAIM(request('/api/scripts/claim', 'POST', {})));
    expect(fake.rpcCalls[0]?.args).toEqual({ p_user_id: USER, p_persona_ids: null });
    expect(body).toEqual({ success: true, script: null });
  });

  it('claims only within the requested persona', async () => {
    signInApiKey();
    const fake = useSupabase({ rpc: { claim_next_video_script: { data: [], error: null } } });
    const response = await CLAIM(request('/api/scripts/claim', 'POST', { personaId: OTHER_PERSONA }));
    expect(response.status).toBe(200);
    expect(fake.rpcCalls[0]?.args).toEqual({ p_user_id: USER, p_persona_ids: [OTHER_PERSONA] });
  });

  it('logs and answers 500 when the claim fails', async () => {
    useSupabase({ rpc: { claim_next_video_script: { data: null, error: { message: 'down' } } } });
    const response = await CLAIM(request('/api/scripts/claim', 'POST', { personaId: PERSONA }));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('500 Failed to process the script.'), { message: 'down' }, expect.any(Object));
  });
});

describe('the maximum number of scripts', () => {
  it('answers 409 with the limit when the database refuses one more script', async () => {
    useSupabase({
      results: {
        personas: [{ data: { id: PERSONA }, error: null }],
        video_scripts: [{ data: null, error: { code: 'VSL01', message: 'video_scripts: user already has the maximum of 500 scripts' } }],
      },
    });
    const response = await POST(request('/api/scripts', 'POST', NEW_SCRIPT));
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({
      success: false,
      code: 'SCRIPT_LIMIT_REACHED',
      error: 'This account already has 500 scripts that no post uses. Delete one before you add more.',
    });
  });
});

describe('DELETE /api/scripts/[id]', () => {
  const remove = (id = SCRIPT): Promise<Response> => DELETE_ONE(request(`/api/scripts/${id}`, 'DELETE'), params(id));

  it('returns the unauthenticated response untouched', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: new Response(JSON.stringify({ error: 'Auth required' }), { status: 401 }) as unknown as NextResponse,
    });
    const fake = useSupabase({});
    expect((await remove()).status).toBe(401);
    expect(fake.queries).toHaveLength(0);
  });

  it.each(['ready', 'used', 'discarded'])('deletes a %s script of the caller that no post uses', async (status) => {
    const fake = useSupabase({
      results: {
        video_scripts: [{ data: row({ status }), error: null }, { data: [{ id: SCRIPT }], error: null }],
        scheduled_posts: [{ data: [], error: null }],
      },
    });
    const response = await remove();
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({ success: true });
    expect(fake.queries.map((query) => query.table)).toEqual(['video_scripts', 'scheduled_posts', 'video_scripts']);
    expect(fake.queries[1]?.calls).toEqual([['select', 'id'], ['eq', 'script_id', SCRIPT], ['limit', 1]]);
    expect(fake.queries[2]?.calls).toEqual([
      ['delete'],
      ['eq', 'id', SCRIPT],
      ['eq', 'user_id', USER],
      ['eq', 'status', status],
      ['select', 'id'],
    ]);
  });

  it('answers 404 for a script the caller does not have and for a malformed id', async () => {
    useSupabase({ results: { video_scripts: [{ data: null, error: null }] } });
    const response = await remove();
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_NOT_FOUND', field: 'id' });
    expect((await remove('nope')).status).toBe(404);
  });

  it('keeps a script in production, which an agent is turning into a video', async () => {
    const fake = useSupabase({ results: { video_scripts: [{ data: row({ status: 'in_production' }), error: null }] } });
    const response = await remove();
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_STATE_CONFLICT', status: 'in_production' });
    expect(fake.queries).toHaveLength(1);
  });

  it('keeps a script that a post uses', async () => {
    const fake = useSupabase({
      results: { video_scripts: [{ data: row({ status: 'used' }), error: null }], scheduled_posts: [{ data: [{ id: 'post-1' }], error: null }] },
    });
    const response = await remove();
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'SCRIPT_IN_USE', field: 'id' });
    expect(fake.queries).toHaveLength(2);
  });

  it.each([
    ['another agent took it', { data: row({ status: 'in_production' }), error: null }, 409, { code: 'SCRIPT_STATE_CONFLICT', status: 'in_production' }],
    ['it is already deleted', { data: null, error: null }, 404, { code: 'SCRIPT_NOT_FOUND' }],
    ['the new read fails', { data: null, error: { message: 'down' } }, 500, { error: 'Failed to process the script.' }],
  ])('tells what changed when the script is not deleted because %s', async (_reason, current, status, body) => {
    useSupabase({
      results: {
        video_scripts: [{ data: row(), error: null }, { data: [], error: null }, current],
        scheduled_posts: [{ data: [], error: null }],
      },
    });
    const response = await remove();
    expect(response.status).toBe(status);
    expect(await json(response)).toMatchObject(body);
  });

  const down = { data: null, error: { message: 'down' } };
  const found = { data: row(), error: null };

  it.each([
    ['the script read', { video_scripts: [down] }],
    ['the post read', { video_scripts: [found], scheduled_posts: [down] }],
    ['the delete', { video_scripts: [found, down], scheduled_posts: [{ data: [], error: null }] }],
  ])('answers 500 when %s fails', async (_step, results) => {
    useSupabase({ results });
    const response = await remove();
    expect(response.status).toBe(500);
    expect(await json(response)).toMatchObject({ error: 'Failed to process the script.' });
  });
});
