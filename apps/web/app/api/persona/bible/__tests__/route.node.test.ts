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
  PERSONA_BIBLE_REASON_MAX_LENGTH,
  SavedPersonaBibleResponseSchema,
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

const SAVED_AT = '2026-12-20T03:00:00.000Z';

interface Setup {
  row?: { id: string; bible: unknown; bible_updated_at: string | null } | null;
  readError?: { code: string; message: string } | null;
  saved?: unknown;
  saveError?: { code: string; message: string } | null;
  auth?: { isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] };
}

function setup(options: Setup = {}) {
  const eqCalls: Array<[string, unknown]> = [];
  const selects: string[] = [];
  const saves: Array<Record<string, unknown>> = [];
  const row = options.row === undefined ? { id: PERSONA_ID, bible: BIBLE, bible_updated_at: STORED_AT } : options.row;
  const builder = {
    select: vi.fn((columns: string) => {
      selects.push(columns);
      return builder;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      eqCalls.push([column, value]);
      return builder;
    }),
    maybeSingle: vi.fn(async () => ({ data: options.readError ? null : row, error: options.readError ?? null })),
  };
  const client = {
    from: vi.fn(() => builder),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      saves.push({ name, ...args });
      if (options.saveError) return { data: null, error: options.saveError };
      const saved =
        options.saved ?? [args.p_bible === null ? { version: null, bible_updated_at: null } : { version: 3, bible_updated_at: SAVED_AT }];
      return { data: saved, error: null };
    }),
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { client, eqCalls, selects, saves };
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
  function save(overrides: Record<string, unknown> = {}) {
    return {
      name: 'save_persona_bible',
      p_persona_id: PERSONA_ID,
      p_user_id: USER_ID,
      p_bible: BIBLE,
      p_author: 'owner',
      p_reason: null,
      p_evidence_post_ids: null,
      p_restored_from: null,
      ...overrides,
    };
  }

  it('saves a new version as the owner and returns its number and stamp', async () => {
    const { saves } = setup();
    const res = await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(SavedPersonaBibleResponseSchema.safeParse(body).success).toBe(true);
    expect(SetPersonaBibleResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ success: true, bible: BIBLE, bibleUpdatedAt: SAVED_AT, version: 3 });
    expect(saves).toEqual([save()]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(RATE_LIMITS.personaWrite);
  });

  it.each([
    ['an API key', { isApiKey: true }],
    ['an OAuth app', { isOAuth: true }],
  ])('records %s as the agent author', async (_label, auth) => {
    const { saves } = setup({ auth });
    await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }));
    expect(saves).toEqual([save({ p_author: 'agent' })]);
  });

  it('keeps a trimmed reason with the version', async () => {
    const { saves } = setup();
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE, reason: '  tone tested better  ' }))).status).toBe(200);
    expect(saves).toEqual([save({ p_reason: 'tone tested better' })]);
  });

  it('never marks a save as a restore, whatever its reason says', async () => {
    const { saves } = setup();
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE, reason: 'rollback to v1' }))).status).toBe(200);
    expect(saves).toEqual([save({ p_reason: 'rollback to v1', p_restored_from: null })]);
  });

  it('trims text before it stores it', async () => {
    const { saves } = setup();
    await PUT(putRequest({ personaId: PERSONA_ID, bible: { version: 1, summary: '  Ana  ', pillars: [' money '] } }));
    expect(saves).toEqual([save({ p_bible: { version: 1, summary: 'Ana', pillars: ['money'] } })]);
  });

  it('clears the bible with null and with a version-only bible, writing no version', async () => {
    const { saves } = setup();
    const cleared = await json(await PUT(putRequest({ personaId: PERSONA_ID, bible: null })));
    expect(cleared).toEqual({ success: true, bible: null, bibleUpdatedAt: null, version: null });
    await PUT(putRequest({ personaId: PERSONA_ID, bible: { version: 1 } }));
    expect(saves).toEqual([save({ p_bible: null }), save({ p_bible: null })]);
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
    ['a blank reason', { personaId: PERSONA_ID, bible: BIBLE, reason: '   ' }, 'reason'],
    ['a non-string reason', { personaId: PERSONA_ID, bible: BIBLE, reason: 7 }, 'reason'],
    ['a multi-line reason', { personaId: PERSONA_ID, bible: BIBLE, reason: 'a\nb' }, 'reason'],
    ['a too long reason', { personaId: PERSONA_ID, bible: BIBLE, reason: 'x'.repeat(PERSONA_BIBLE_REASON_MAX_LENGTH + 1) }, 'reason'],
    ['a reason on a clear', { personaId: PERSONA_ID, bible: null, reason: 'start over' }, 'reason'],
    ['a reason on a version-only clear', { personaId: PERSONA_ID, bible: { version: 1 }, reason: 'start over' }, 'reason'],
  ])('answers 400 for %s', async (_label, body, field) => {
    const { saves } = setup();
    const res = await PUT(putRequest(body));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ field });
    expect(saves).toEqual([]);
  });

  it('answers 400 for invalid JSON, a non-object body and an oversized body', async () => {
    setup();
    expect((await PUT(putRequest('{nope', true))).status).toBe(400);
    expect((await PUT(putRequest([1, 2]))).status).toBe(400);
    const huge = { personaId: PERSONA_ID, bible: { version: 1, notes: 'x'.repeat(PERSONA_BIBLE_MAX_BYTES + 2048) } };
    expect((await PUT(putRequest(huge))).status).toBe(400);
  });

  it('answers 403 for a persona outside the API key scope and writes nothing', async () => {
    const { saves } = setup({ auth: { isApiKey: true, personaIds: [OTHER_PERSONA_ID] } });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(403);
    expect(saves).toEqual([]);
  });

  it('answers 404 when the persona is not the caller\'s', async () => {
    setup({ saveError: { code: 'PT404', message: 'persona not found' } });
    const res = await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }));
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ code: 'PERSONA_NOT_FOUND' });
  });

  it('answers 500 when the save fails or returns an unexpected shape', async () => {
    setup({ saveError: { code: 'XX000', message: 'boom' } });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(500);
    setup({ saved: [] });
    expect((await PUT(putRequest({ personaId: PERSONA_ID, bible: BIBLE }))).status).toBe(500);
  });
});
