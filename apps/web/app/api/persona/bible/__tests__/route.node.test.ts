import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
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

import { GET, PUT } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS } from '@/lib/rate-limit';
import {
  GetPersonaBibleResponseSchema,
  PERSONA_BIBLE_MAX_BYTES,
  SetPersonaBibleResponseSchema,
  type PersonaBible,
} from '@/lib/contracts/persona-bible';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const STORED_AT = '2026-12-01T10:00:00.000Z';
const BIBLE: PersonaBible = {
  version: 1,
  summary: 'Ana, 29, a former bank clerk who explains money without jargon.',
  tone: 'Warm, direct, a little ironic.',
  catchphrases: ['idle money is sad money'],
  avoid: ['crypto tips', 'promises of returns'],
};

interface Setup {
  row?: { id: string; bible: unknown; bible_updated_at: string | null } | null;
  readError?: { code: string; message: string } | null;
  updatedRows?: Array<{ id: string }>;
  updateError?: { code: string; message: string } | null;
  auth?: { isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] };
}

function setup(options: Setup = {}) {
  const eqCalls: Array<[string, unknown]> = [];
  const selects: string[] = [];
  const updates: unknown[] = [];
  const row = options.row === undefined ? { id: PERSONA_ID, bible: BIBLE, bible_updated_at: STORED_AT } : options.row;
  const updatedRows = options.updatedRows ?? [{ id: PERSONA_ID }];
  let writing = false;
  const builder = {
    select: vi.fn((columns: string) => {
      selects.push(columns);
      if (writing) {
        return Promise.resolve({ data: options.updateError ? null : updatedRows, error: options.updateError ?? null });
      }
      return builder;
    }),
    update: vi.fn((values: unknown) => {
      updates.push(values);
      writing = true;
      return builder;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      eqCalls.push([column, value]);
      return builder;
    }),
    maybeSingle: vi.fn(async () => ({ data: options.readError ? null : row, error: options.readError ?? null })),
  };
  const client = { from: vi.fn(() => builder) };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { client, eqCalls, selects, updates };
}

function getRequest(personaId: string | null = PERSONA_ID): Request {
  const query = personaId === null ? '' : `?personaId=${personaId}`;
  return new Request(`http://localhost/api/persona/bible${query}`);
}

function putRequest(body: unknown, raw = false): Request {
  return new Request('http://localhost/api/persona/bible', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: raw ? String(body) : JSON.stringify(body),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/persona/bible', () => {
  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await GET(getRequest())).status).toBe(401);
  });

  it('returns the stored bible scoped to the caller', async () => {
    const { eqCalls, selects } = setup();
    const res = await GET(getRequest());
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(GetPersonaBibleResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ success: true, bible: BIBLE, bibleUpdatedAt: STORED_AT });
    expect(selects).toEqual(['id, name, bible, bible_updated_at']);
    expect(eqCalls).toEqual([['id', PERSONA_ID], ['user_id', USER_ID]]);
  });

  it('returns null when no bible was written', async () => {
    setup({ row: { id: PERSONA_ID, bible: null, bible_updated_at: null } });
    const body = await json(await GET(getRequest()));
    expect(body).toEqual({ success: true, bible: null, bibleUpdatedAt: null });
  });

  it('uses the browser budget for a session and the machine budget for an API key', async () => {
    setup();
    await GET(getRequest());
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaBible.browser);
    setup({ auth: { isApiKey: true } });
    await GET(getRequest());
    expect(vi.mocked(applyRateLimit).mock.calls[1]?.[1]).toBe(CALLER_RATE_LIMITS.personaBible.machine);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
  });

  it('rejects a missing or malformed personaId', async () => {
    setup();
    expect((await GET(getRequest(null))).status).toBe(400);
    const res = await GET(getRequest('not-a-uuid'));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ field: 'personaId' });
  });

  it('answers 403 for a persona outside the API key scope', async () => {
    setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ code: 'PERSONA_SCOPE_DENIED', field: 'personaId' });
  });

  it('answers 404 for a persona of another account', async () => {
    setup({ row: null });
    expect((await GET(getRequest())).status).toBe(404);
  });

  it('answers 500 when the lookup fails or the stored bible is invalid', async () => {
    setup({ readError: { code: 'XX000', message: 'boom' } });
    expect((await GET(getRequest())).status).toBe(500);
    setup({ row: { id: PERSONA_ID, bible: { version: 9 }, bible_updated_at: STORED_AT } });
    expect((await GET(getRequest())).status).toBe(500);
  });
});

describe('PUT /api/persona/bible', () => {
  it('replaces the bible, stamps the time and scopes the write to the caller', async () => {
    const { updates, eqCalls } = setup();
    const res = await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(SetPersonaBibleResponseSchema.safeParse(body).success).toBe(true);
    expect(body.bible).toEqual(BIBLE);
    expect(typeof body.bibleUpdatedAt).toBe('string');
    expect(updates).toEqual([{ bible: BIBLE, bible_updated_at: body.bibleUpdatedAt }]);
    expect(eqCalls).toEqual([['id', PERSONA_ID], ['user_id', USER_ID]]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(RATE_LIMITS.personaWrite);
  });

  it('trims text before it stores it', async () => {
    const { updates } = setup();
    await PUT(putRequest({ personaId: PERSONA_ID, bible: { version: 1, summary: '  Ana  ', pillars: [' money '] } }));
    expect(updates).toEqual([{ bible: { version: 1, summary: 'Ana', pillars: ['money'] }, bible_updated_at: expect.any(String) }]);
  });

  it('clears the bible with null and with a version-only bible', async () => {
    const { updates } = setup();
    const cleared = await json(await PUT(putRequest({ personaId: PERSONA_ID, bible: null })));
    expect(cleared).toEqual({ success: true, bible: null, bibleUpdatedAt: null });
    await PUT(putRequest({ personaId: PERSONA_ID, bible: { version: 1 } }));
    expect(updates).toEqual([
      { bible: null, bible_updated_at: null },
      { bible: null, bible_updated_at: null },
    ]);
  });

  it.each([
    ['an unknown body field', { personaId: PERSONA_ID, bible: BIBLE, extra: 1 }, 'body'],
    ['a missing bible', { personaId: PERSONA_ID }, 'bible'],
    ['an unknown bible key', { personaId: PERSONA_ID, bible: { ...BIBLE, mood: 'x' } }, 'bible'],
    ['a wrong version', { personaId: PERSONA_ID, bible: { ...BIBLE, version: 2 } }, 'bible'],
    ['an empty list', { personaId: PERSONA_ID, bible: { version: 1, avoid: [] } }, 'bible'],
    ['a multi-line list item', { personaId: PERSONA_ID, bible: { version: 1, avoid: ['a\nb'] } }, 'bible'],
    ['a missing personaId', { bible: BIBLE }, 'personaId'],
    ['a non-uuid personaId', { personaId: 'nope', bible: BIBLE }, 'personaId'],
  ])('answers 400 for %s', async (_label, body, field) => {
    const { updates } = setup();
    const res = await PUT(putRequest(body));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ field });
    expect(updates).toEqual([]);
  });

  it('answers 400 for invalid JSON, a non-object body and an oversized body', async () => {
    setup();
    expect((await PUT(putRequest('{nope', true))).status).toBe(400);
    expect((await PUT(putRequest([1, 2]))).status).toBe(400);
    const huge = { personaId: PERSONA_ID, bible: { version: 1, notes: 'x'.repeat(PERSONA_BIBLE_MAX_BYTES + 2048) } };
    expect((await PUT(putRequest(huge))).status).toBe(400);
  });

  it('answers 403 for a persona outside the API key scope and writes nothing', async () => {
    const { updates } = setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(403);
    expect(updates).toEqual([]);
  });

  it('answers 404 when no row of the caller matches', async () => {
    setup({ updatedRows: [] });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(404);
  });

  it('answers 500 when the update fails', async () => {
    setup({ updateError: { code: 'XX000', message: 'boom' } });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(500);
  });
});
