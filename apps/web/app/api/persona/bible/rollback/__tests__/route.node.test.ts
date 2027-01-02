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

import { POST } from '../route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { RollbackPersonaBibleResponseSchema } from '@/lib/contracts/persona-bible';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const SAVED_AT = '2026-12-20T03:00:00.000Z';
const OLD_BIBLE = { version: 1, tone: 'Warm and direct.' };

interface Setup {
  target?: unknown;
  lookupError?: { code: string; message: string } | null;
  saved?: unknown;
  saveError?: { code: string; message: string } | null;
  auth?: { isApiKey?: boolean; isOAuth?: boolean; personaIds?: string[] };
}

function setup(options: Setup = {}) {
  const eqCalls: Array<[string, unknown]> = [];
  const saves: Array<Record<string, unknown>> = [];
  const target =
    options.target === undefined
      ? { version: 2, author: 'agent', origin: 'direct', proposal_id: null, reason: null, evidence_post_ids: null, restored_from: null, created_at: '2026-12-02T10:00:00.000Z', bible: OLD_BIBLE }
      : options.target;
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn((column: string, value: unknown) => {
      eqCalls.push([column, value]);
      return builder;
    }),
    maybeSingle: vi.fn(async () => (options.lookupError ? { data: null, error: options.lookupError } : { data: target, error: null })),
  };
  const client = {
    from: vi.fn(() => builder),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      saves.push({ name, ...args });
      if (options.saveError) return { data: null, error: options.saveError };
      return { data: options.saved ?? [{ version: 5, bible_updated_at: SAVED_AT }], error: null };
    }),
  };
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { eqCalls, saves };
}

function postRequest(body: unknown, raw = false): Request {
  return new Request('http://localhost/api/persona/bible/rollback', {
    method: 'POST',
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

describe('POST /api/persona/bible/rollback', () => {
  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await POST(postRequest({ personaId: PERSONA_ID, version: 2 }))).status).toBe(401);
  });

  it('saves the chosen version as a new owner version that records where it came from', async () => {
    const { eqCalls, saves } = setup();
    const res = await POST(postRequest({ personaId: PERSONA_ID, version: 2 }));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(RollbackPersonaBibleResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ success: true, bible: OLD_BIBLE, bibleUpdatedAt: SAVED_AT, version: 5, restoredFrom: 2 });
    expect(eqCalls).toEqual([
      ['persona_id', PERSONA_ID],
      ['user_id', USER_ID],
      ['version', 2],
    ]);
    expect(saves).toEqual([
      {
        name: 'save_persona_bible',
        p_persona_id: PERSONA_ID,
        p_user_id: USER_ID,
        p_bible: OLD_BIBLE,
        p_author: 'owner',
        p_reason: null,
        p_evidence_post_ids: null,
        p_restored_from: 2,
        p_origin: 'rollback',
        p_proposal_id: null,
      },
    ]);
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(RATE_LIMITS.personaWrite);
  });

  it.each([
    ['an API key', { isApiKey: true, personaIds: [PERSONA_ID] }],
    ['an OAuth app', { isOAuth: true }],
  ])('refuses %s with 403 and changes nothing', async (_label, auth) => {
    const { saves, eqCalls } = setup({ auth });
    const res = await POST(postRequest({ personaId: PERSONA_ID, version: 2 }));
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ code: 'BROWSER_SESSION_REQUIRED' });
    expect(saves).toEqual([]);
    expect(eqCalls).toEqual([]);
  });

  it('answers 404 for a version the persona does not have', async () => {
    const { saves } = setup({ target: null });
    const res = await POST(postRequest({ personaId: PERSONA_ID, version: 9 }));
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ code: 'PERSONA_BIBLE_VERSION_NOT_FOUND', field: 'version' });
    expect(saves).toEqual([]);
  });

  it('answers 404 when the persona is no longer the caller\'s', async () => {
    setup({ saveError: { code: 'PT404', message: 'persona not found' } });
    const res = await POST(postRequest({ personaId: PERSONA_ID, version: 2 }));
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ code: 'PERSONA_NOT_FOUND' });
  });

  it.each([
    ['a missing version', { personaId: PERSONA_ID }, 'version'],
    ['a zero version', { personaId: PERSONA_ID, version: 0 }, 'version'],
    ['a fractional version', { personaId: PERSONA_ID, version: 1.5 }, 'version'],
    ['a text version', { personaId: PERSONA_ID, version: '2' }, 'version'],
    ['a missing personaId', { version: 2 }, 'personaId'],
    ['a non-uuid personaId', { personaId: 'nope', version: 2 }, 'personaId'],
    ['an unknown field', { personaId: PERSONA_ID, version: 2, reason: 'x' }, 'body'],
  ])('answers 400 for %s', async (_label, body, field) => {
    const { saves } = setup();
    const res = await POST(postRequest(body));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ code: 'VALIDATION_FAILED', field });
    expect(saves).toEqual([]);
  });

  it('answers 400 for invalid JSON and a non-object body', async () => {
    setup();
    expect((await POST(postRequest('{nope', true))).status).toBe(400);
    expect((await POST(postRequest([1]))).status).toBe(400);
  });

  it('answers 500 when the lookup or the save fails, or the stored version is invalid', async () => {
    setup({ lookupError: { code: 'XX000', message: 'boom' } });
    expect((await POST(postRequest({ personaId: PERSONA_ID, version: 2 }))).status).toBe(500);
    setup({ saveError: { code: 'XX000', message: 'boom' } });
    expect((await POST(postRequest({ personaId: PERSONA_ID, version: 2 }))).status).toBe(500);
    setup({ target: { version: 2, author: 'agent', origin: 'direct', proposal_id: null, reason: null, evidence_post_ids: null, restored_from: null, created_at: 'x', bible: { version: 7 } } });
    expect((await POST(postRequest({ personaId: PERSONA_ID, version: 2 }))).status).toBe(500);
    setup({ saved: [{ version: null, bible_updated_at: null }] });
    expect((await POST(postRequest({ personaId: PERSONA_ID, version: 2 }))).status).toBe(500);
  });
});
