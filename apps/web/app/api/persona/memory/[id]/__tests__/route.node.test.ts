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

import { DELETE, PATCH } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { PersonaMemorySchema } from '@/lib/contracts/persona-memory';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '../../../__tests__/fake-supabase';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const MEMORY_ID = '33333333-3333-4333-8333-333333333333';
const ROW = {
  id: MEMORY_ID,
  persona_id: PERSONA_ID,
  kind: 'decision',
  content: 'Never talk politics.',
  source: 'web',
  pinned: false,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-02T10:00:00.000Z',
};

interface Setup {
  lookup?: FakeResult;
  write?: FakeResult;
  auth?: { isApiKey?: boolean; personaIds?: string[] };
}

function setup(options: Setup = {}) {
  const { client, calls } = fakeSupabase((call: FakeCall) => {
    if (hasOp(call, 'update')) return options.write ?? { data: ROW };
    if (hasOp(call, 'delete')) return options.write ?? { data: [{ id: MEMORY_ID }] };
    return options.lookup ?? { data: { id: MEMORY_ID, persona_id: PERSONA_ID } };
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { calls };
}

function context(id = MEMORY_ID) {
  return { params: Promise.resolve({ id }) };
}

function patchRequest(body: unknown): Request {
  return new Request(`http://localhost/api/persona/memory/${MEMORY_ID}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function deleteRequest(): Request {
  return new Request(`http://localhost/api/persona/memory/${MEMORY_ID}`, { method: 'DELETE' });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PATCH /api/persona/memory/[id]', () => {
  it('changes the given fields, stamps updated_at and scopes the write to the owner', async () => {
    const { calls } = setup();
    const res = await PATCH(patchRequest({ pinned: true, content: ' Never talk politics. ' }), context());
    expect(res.status).toBe(200);
    expect(PersonaMemorySchema.parse((await json(res)).memory).id).toBe(MEMORY_ID);
    const write = calls.find((call) => hasOp(call, 'update')) as FakeCall;
    const values = opArgs(write, 'update')[0]?.[0] as Record<string, unknown>;
    expect(values).toMatchObject({ pinned: true, content: 'Never talk politics.' });
    expect(typeof values.updated_at).toBe('string');
    expect(opArgs(write, 'eq')).toEqual([['id', MEMORY_ID], ['user_id', USER_ID]]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(RATE_LIMITS.personaWrite);
  });

  it.each([
    [{}, 'at least one'],
    [{ kind: 'rumor' }, 'kind'],
    [{ content: '' }, 'content'],
    [{ personaId: PERSONA_ID, pinned: true }, 'personaId'],
    [{ pinned: 'yes' }, 'pinned'],
  ])('answers 400 for %j', async (body, fragment) => {
    setup();
    const res = await PATCH(patchRequest(body), context());
    expect(res.status).toBe(400);
    expect(String((await json(res)).error)).toContain(fragment);
  });

  it('answers 400 for an id that is not a UUID', async () => {
    setup();
    expect((await PATCH(patchRequest({ pinned: true }), context('nope'))).status).toBe(400);
  });

  it('answers 404 for a memory of another user and when the row vanished before the write', async () => {
    setup({ lookup: { data: null } });
    const res = await PATCH(patchRequest({ pinned: true }), context());
    expect(res.status).toBe(404);
    expect((await json(res)).code).toBe('PERSONA_MEMORY_NOT_FOUND');
    setup({ write: { data: null } });
    expect((await PATCH(patchRequest({ pinned: true }), context())).status).toBe(404);
  });

  it('answers 403 when a scoped key does not include the persona of the memory', async () => {
    const { calls } = setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    expect((await PATCH(patchRequest({ pinned: true }), context())).status).toBe(403);
    expect(calls.some((call) => hasOp(call, 'update'))).toBe(false);
  });

  it('answers 500 when the lookup or the write fails', async () => {
    setup({ lookup: { error: { code: '57014', message: 'timeout' } } });
    expect((await PATCH(patchRequest({ pinned: true }), context())).status).toBe(500);
    setup({ write: { error: { code: '57014', message: 'timeout' } } });
    expect((await PATCH(patchRequest({ pinned: true }), context())).status).toBe(500);
  });

  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await PATCH(patchRequest({ pinned: true }), context())).status).toBe(401);
  });
});

describe('DELETE /api/persona/memory/[id]', () => {
  it('deletes the memory of the owner', async () => {
    const { calls } = setup();
    const res = await DELETE(deleteRequest(), context());
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ success: true, id: MEMORY_ID });
    const write = calls.find((call) => hasOp(call, 'delete')) as FakeCall;
    expect(opArgs(write, 'eq')).toEqual([['id', MEMORY_ID], ['user_id', USER_ID]]);
  });

  it('answers 404 when nothing was deleted and 500 when the delete fails', async () => {
    setup({ write: { data: [] } });
    expect((await DELETE(deleteRequest(), context())).status).toBe(404);
    setup({ write: { error: { code: '57014', message: 'timeout' } } });
    expect((await DELETE(deleteRequest(), context())).status).toBe(500);
  });

  it('answers 403 for a scoped key without the persona', async () => {
    const { calls } = setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    expect((await DELETE(deleteRequest(), context())).status).toBe(403);
    expect(calls.some((call) => hasOp(call, 'delete'))).toBe(false);
  });
});
