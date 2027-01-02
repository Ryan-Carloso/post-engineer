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

import { GET } from '../route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import {
  ListPersonaBibleVersionsResponseSchema,
  PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT,
  PERSONA_BIBLE_VERSIONS_MAX_LIMIT,
} from '@/lib/contracts/persona-bible';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const POST_ID = '33333333-3333-4333-8333-333333333333';

function versionRow(version: number, overrides: Record<string, unknown> = {}) {
  return {
    version,
    author: version % 2 === 0 ? 'agent' : 'owner',
    origin: version === 3 ? 'rollback' : 'direct',
    proposal_id: null,
    reason: version === 1 ? 'initial' : null,
    evidence_post_ids: version === 2 ? [POST_ID] : null,
    restored_from: version === 3 ? 1 : null,
    created_at: `2026-12-0${version}T10:00:00.000Z`,
    bible: { version: 1, tone: `tone ${version}` },
    ...overrides,
  };
}

interface Setup {
  rows?: unknown[];
  listError?: { code: string; message: string } | null;
  persona?: { id: string } | null;
  auth?: { isApiKey?: boolean; isOAuth?: boolean };
}

function setup(options: Setup = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const tables: string[] = [];
  let table = '';
  const rows = options.rows ?? [versionRow(3), versionRow(2), versionRow(1)];
  const builder = {
    select: vi.fn((columns: string) => {
      calls.push(['select', columns]);
      return builder;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      calls.push(['eq', column, value]);
      return builder;
    }),
    lt: vi.fn((column: string, value: unknown) => {
      calls.push(['lt', column, value]);
      return builder;
    }),
    order: vi.fn((column: string, value: unknown) => {
      calls.push(['order', column, value]);
      return builder;
    }),
    limit: vi.fn(async (count: number) => {
      calls.push(['limit', count]);
      return options.listError ? { data: null, error: options.listError } : { data: rows.slice(0, count), error: null };
    }),
    maybeSingle: vi.fn(async () => ({ data: options.persona === undefined ? { id: PERSONA_ID } : options.persona, error: null })),
  };
  const client = {
    from: vi.fn((name: string) => {
      table = name;
      tables.push(table);
      return builder;
    }),
  };
  vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', ...options.auth },
    error: null,
  } as never);
  return { calls, tables };
}

function getRequest(query: string): Request {
  return new Request(`http://localhost/api/persona/bible/versions${query}`);
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/persona/bible/versions', () => {
  it('answers 401 without a session', async () => {
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false }, { status: 401 }),
    } as never);
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(401);
  });

  it('lists the versions newest first for the caller, through the session client', async () => {
    const { calls, tables } = setup();
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(ListPersonaBibleVersionsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.nextBefore).toBeNull();
    expect(body.versions).toEqual([
      { version: 3, author: 'owner', origin: 'rollback', proposalId: null, reason: null, evidencePostIds: null, restoredFrom: 1, createdAt: '2026-12-03T10:00:00.000Z', bible: { version: 1, tone: 'tone 3' } },
      { version: 2, author: 'agent', origin: 'direct', proposalId: null, reason: null, evidencePostIds: [POST_ID], restoredFrom: null, createdAt: '2026-12-02T10:00:00.000Z', bible: { version: 1, tone: 'tone 2' } },
      { version: 1, author: 'owner', origin: 'direct', proposalId: null, reason: 'initial', evidencePostIds: null, restoredFrom: null, createdAt: '2026-12-01T10:00:00.000Z', bible: { version: 1, tone: 'tone 1' } },
    ]);
    expect(tables).toEqual(['persona_bible_versions']);
    expect(calls).toEqual([
      ['select', 'version, author, origin, proposal_id, reason, evidence_post_ids, restored_from, created_at, bible'],
      ['eq', 'persona_id', PERSONA_ID],
      ['eq', 'user_id', USER_ID],
      ['order', 'version', { ascending: false }],
      ['limit', PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT + 1],
    ]);
    expect(createSupabaseServerClient).toHaveBeenCalled();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaBible.browser);
  });

  it('pages with limit and before and points at the next page', async () => {
    const { calls } = setup();
    const body = await json(await GET(getRequest(`?personaId=${PERSONA_ID}&limit=2&before=9`)));
    expect(calls).toContainEqual(['lt', 'version', 9]);
    expect(calls).toContainEqual(['limit', 3]);
    expect((body.versions as Array<{ version: number }>).map((item) => item.version)).toEqual([3, 2]);
    expect(body.nextBefore).toBe(2);
  });

  it('reads with the service client and the machine budget for an API key', async () => {
    setup({ auth: { isApiKey: true } });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(200);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
    expect(vi.mocked(applyRateLimit).mock.calls[0]?.[1]).toBe(CALLER_RATE_LIMITS.personaBible.machine);
  });

  it('answers an API key for any persona of its owner', async () => {
    setup({ auth: { isApiKey: true } });
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(200);
  });

  it.each([
    ['a missing personaId', '', 'personaId'],
    ['a non-uuid personaId', '?personaId=nope', 'personaId'],
    ['a zero limit', `?personaId=${PERSONA_ID}&limit=0`, 'limit'],
    ['a limit over the cap', `?personaId=${PERSONA_ID}&limit=${PERSONA_BIBLE_VERSIONS_MAX_LIMIT + 1}`, 'limit'],
    ['a fractional limit', `?personaId=${PERSONA_ID}&limit=1.5`, 'limit'],
    ['a before of 1', `?personaId=${PERSONA_ID}&before=1`, 'before'],
    ['a text before', `?personaId=${PERSONA_ID}&before=x`, 'before'],
    ['an unknown parameter', `?personaId=${PERSONA_ID}&page=2`, 'query'],
  ])('answers 400 for %s', async (_label, query, field) => {
    const { tables } = setup();
    const res = await GET(getRequest(query));
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ code: 'VALIDATION_FAILED', field });
    expect(tables).toEqual([]);
  });

  it('answers an empty page for a persona with no versions yet', async () => {
    const { tables } = setup({ rows: [] });
    const body = await json(await GET(getRequest(`?personaId=${PERSONA_ID}`)));
    expect(body).toEqual({ success: true, versions: [], nextBefore: null });
    expect(tables).toEqual(['persona_bible_versions', 'personas']);
  });

  it('answers 404 for a persona of another account', async () => {
    setup({ rows: [], persona: null });
    const res = await GET(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ code: 'PERSONA_NOT_FOUND' });
  });

  it('strips the legacy approved suffix only from an owner-approved proposal version', async () => {
    setup({
      rows: [
        versionRow(3, { author: 'agent', origin: 'proposal_owner', proposal_id: POST_ID, reason: 'A/B test t3 won (clear), approved by owner', restored_from: null }),
        versionRow(2, { author: 'agent', origin: 'proposal_auto', proposal_id: POST_ID, reason: 'A/B test t2 won (clear), approved by owner' }),
        versionRow(1, { reason: 'initial, approved by owner' }),
      ],
    });
    const body = await json(await GET(getRequest(`?personaId=${PERSONA_ID}`)));
    expect(body.versions).toMatchObject([
      { origin: 'proposal_owner', proposalId: POST_ID, reason: 'A/B test t3 won (clear)' },
      { origin: 'proposal_auto', proposalId: POST_ID, reason: 'A/B test t2 won (clear), approved by owner' },
      { origin: 'direct', proposalId: null, reason: 'initial, approved by owner' },
    ]);
  });

  it('answers 500 when the list fails or a stored version is invalid', async () => {
    setup({ listError: { code: 'XX000', message: 'boom' } });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
    setup({ rows: [versionRow(1, { bible: { version: 9 } })] });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
    setup({ rows: [versionRow(1, { author: 'robot' })] });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
    setup({ rows: [versionRow(1, { restored_from: 0 })] });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
    setup({ rows: [versionRow(1, { origin: 'approved' })] });
    expect((await GET(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(500);
  });
});
