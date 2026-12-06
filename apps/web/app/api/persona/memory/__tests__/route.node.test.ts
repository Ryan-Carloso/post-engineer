import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureAs: vi.fn(),
  captureException: vi.fn(),
  captureExceptionAs: vi.fn(),
}));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => posthogMock) }));

import { GET, POST } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS } from '@/lib/rate-limit';
import {
  ListPersonaMemoriesResponseSchema,
  PERSONA_MEMORY_LIST_DEFAULT_LIMIT,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  PersonaMemorySchema,
} from '@/lib/contracts/persona-memory';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '../../__tests__/fake-supabase';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const ROW = {
  id: '33333333-3333-4333-8333-333333333333',
  persona_id: PERSONA_ID,
  kind: 'learning',
  content: 'Hooks with a number got twice the views.',
  source: 'claude-code',
  pinned: true,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
};

interface Setup {
  persona?: FakeResult;
  list?: FakeResult;
  count?: FakeResult;
  insert?: FakeResult;
  auth?: { isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] };
}

function setup(options: Setup = {}) {
  const { client, calls } = fakeSupabase((call: FakeCall) => {
    if (call.table === 'personas') return options.persona ?? { data: { id: PERSONA_ID } };
    if (hasOp(call, 'insert')) return options.insert ?? { data: ROW };
    const select = opArgs(call, 'select')[0];
    if ((select?.[1] as { head?: boolean } | undefined)?.head === true) return options.count ?? { count: 3 };
    return options.list ?? { data: [ROW], count: 1 };
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { calls };
}

function getRequest(query: string): Request {
  return new Request(`http://localhost/api/persona/memory${query}`);
}

function postRequest(body: unknown, raw = false): Request {
  return new Request('http://localhost/api/persona/memory', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function memoryCall(calls: FakeCall[], method: string): FakeCall | undefined {
  return calls.find((call) => call.table === 'persona_memories' && hasOp(call, method));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/persona/memory', () => {
  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(401);
  });

  it('lists the memories pinned first, newest first, with the default limit', async () => {
    const { calls } = setup();
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(200);
    const body = ListPersonaMemoriesResponseSchema.parse(await json(res));
    expect(body.memories[0]).toMatchObject({ id: ROW.id, personaId: PERSONA_ID, kind: 'learning', pinned: true, source: 'claude-code' });
    expect(body.total).toBe(1);
    const list = calls.find((call) => call.table === 'persona_memories');
    expect(list).toBeDefined();
    expect(opArgs(list as FakeCall, 'eq')).toEqual([['persona_id', PERSONA_ID], ['user_id', USER_ID]]);
    expect(opArgs(list as FakeCall, 'order')).toEqual([['pinned', { ascending: false }], ['created_at', { ascending: false }]]);
    expect(opArgs(list as FakeCall, 'limit')).toEqual([[PERSONA_MEMORY_LIST_DEFAULT_LIMIT]]);
  });

  it('filters by kind and honours limit', async () => {
    const { calls } = setup();
    await GET(getRequest(`?personaId=${PERSONA_ID}&kind=decision&limit=5`));
    const list = calls.find((call) => call.table === 'persona_memories') as FakeCall;
    expect(opArgs(list, 'eq')).toContainEqual(['kind', 'decision']);
    expect(opArgs(list, 'limit')).toEqual([[5]]);
  });

  it('skips a malformed stored row', async () => {
    setup({ list: { data: [ROW, { ...ROW, id: 'x', kind: 'rumor' }], count: 2 } });
    const body = ListPersonaMemoriesResponseSchema.parse(await json(await GET(getRequest(`?personaId=${PERSONA_ID}`))));
    expect(body.memories.map((memory) => memory.id)).toEqual([ROW.id]);
    expect(body.total).toBe(2);
  });

  it.each([
    ['', 'personaId'],
    [`?personaId=${PERSONA_ID}&kind=rumor`, 'kind'],
    [`?personaId=${PERSONA_ID}&limit=0`, 'limit'],
    [`?personaId=${PERSONA_ID}&limit=${PERSONA_MEMORY_MAX_PER_PERSONA + 1}`, 'limit'],
    ['?personaId=not-a-uuid', 'UUID'],
  ])('answers 400 for %s', async (query, fragment) => {
    setup();
    const res = await GET(getRequest(query));
    expect(res.status).toBe(400);
    expect(String((await json(res)).error)).toContain(fragment);
  });

  it('uses the caller read limit for browsers and machines', async () => {
    setup();
    await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaMemory.browser);
    setup({ auth: { isApiKey: true } });
    await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(vi.mocked(applyRateLimit).mock.calls[1]?.[1]).toBe(CALLER_RATE_LIMITS.personaMemory.machine);
  });

  it('answers 403 for a persona-scoped key without this persona', async () => {
    setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('PERSONA_SCOPE_DENIED');
  });

  it('answers 404 when the persona is not the caller', async () => {
    setup({ persona: { data: null } });
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(404);
    expect((await json(res)).code).toBe('PERSONA_NOT_FOUND');
  });

  it('answers 500 when the persona lookup or the list fails', async () => {
    setup({ persona: { error: { code: '57014', message: 'timeout' } } });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
    setup({ list: { error: { code: '57014', message: 'timeout' } } });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
  });
});

describe('POST /api/persona/memory', () => {
  const VALID = { personaId: PERSONA_ID, kind: 'learning', content: '  Hooks with a number got twice the views.  ' };

  it('stores a trimmed memory with source web for a browser and answers 201', async () => {
    const { calls } = setup();
    const res = await POST(postRequest(VALID));
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(PersonaMemorySchema.parse(body.memory).id).toBe(ROW.id);
    const insert = memoryCall(calls, 'insert') as FakeCall;
    expect(opArgs(insert, 'insert')[0]?.[0]).toEqual({
      persona_id: PERSONA_ID,
      user_id: USER_ID,
      kind: 'learning',
      content: 'Hooks with a number got twice the views.',
      source: 'web',
      pinned: false,
    });
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(RATE_LIMITS.personaWrite);
  });

  it('defaults the source to agent for an API key and keeps an explicit source and pin', async () => {
    const { calls } = setup({ auth: { isApiKey: true } });
    await POST(postRequest(VALID));
    expect((opArgs(memoryCall(calls, 'insert') as FakeCall, 'insert')[0]?.[0] as { source: string }).source).toBe('agent');
    const second = setup({ auth: { isOAuth: true } });
    await POST(postRequest({ ...VALID, source: 'sonnet-bot', pinned: true }));
    expect(opArgs(memoryCall(second.calls, 'insert') as FakeCall, 'insert')[0]?.[0]).toMatchObject({ source: 'sonnet-bot', pinned: true });
  });

  it.each([
    [{ ...VALID, kind: 'rumor' }, 'kind'],
    [{ ...VALID, content: '   ' }, 'content'],
    [{ ...VALID, content: 'x'.repeat(1001) }, 'content'],
    [{ ...VALID, content: 'bad\u0007char' }, 'control characters'],
    [{ ...VALID, source: 'two\nlines' }, 'source'],
    [{ ...VALID, extra: true }, 'extra'],
    [{ kind: 'note', content: 'x' }, 'personaId'],
    [{ ...VALID, personaId: 'nope' }, 'UUID'],
  ])('answers 400 for an invalid body (%#)', async (body, fragment) => {
    setup();
    const res = await POST(postRequest(body));
    expect(res.status).toBe(400);
    expect(String((await json(res)).error)).toContain(fragment);
  });

  it.each([
    ['not json', 'valid JSON'],
    ['[1]', 'JSON object'],
    [JSON.stringify({ ...VALID, content: 'x'.repeat(9000) }), 'bytes'],
  ])('answers 400 for a raw body %#', async (raw, fragment) => {
    setup();
    const res = await POST(postRequest(raw, true));
    expect(res.status).toBe(400);
    expect(String((await json(res)).error)).toContain(fragment);
  });

  it('answers 409 when the persona is full', async () => {
    const { calls } = setup({ count: { count: PERSONA_MEMORY_MAX_PER_PERSONA } });
    const res = await POST(postRequest(VALID));
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('PERSONA_MEMORY_LIMIT_REACHED');
    expect(memoryCall(calls, 'insert')).toBeUndefined();
  });

  it('answers 403, 404 and 500 like the other persona routes', async () => {
    setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    expect((await POST(postRequest(VALID))).status).toBe(403);
    setup({ persona: { data: null } });
    expect((await POST(postRequest(VALID))).status).toBe(404);
    setup({ persona: { error: { code: '57014', message: 'timeout' } } });
    expect((await POST(postRequest(VALID))).status).toBe(500);
    setup({ count: { error: { code: '57014', message: 'timeout' } } });
    expect((await POST(postRequest(VALID))).status).toBe(500);
    setup({ insert: { error: { code: '23514', message: 'check' } } });
    expect((await POST(postRequest(VALID))).status).toBe(500);
  });
});
