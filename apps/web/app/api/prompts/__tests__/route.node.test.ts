import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireSupabaseSession = vi.hoisted(() => vi.fn());
const holder = vi.hoisted(() => ({ db: null as unknown }));
const applyRateLimit = vi.hoisted(() => vi.fn(async () => null));

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit,
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => holder.db }));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-error-reporting')>()),
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
}));

import { GET as listPrompts, POST as createPrompt } from '../route';
import { GET as getPrompt, PATCH as patchPrompt, DELETE as deletePrompt } from '../[slug]/route';
import { GetPromptResponseSchema, ListPromptsResponseSchema, USER_PROMPT_LIMITS } from '@/lib/contracts/prompts';
import { createFakeUserPromptsDb, type FakeUserPromptsDb } from '@/lib/__tests__/support/fake-user-prompts-db';

const ALICE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const PROMPT_LINKED = '99999999-9999-4999-8999-999999999991';
const PROMPT_UNLINKED = '99999999-9999-4999-8999-999999999992';
const PROMPT_BOB_LINKED = '99999999-9999-4999-8999-999999999993';

function authenticatedAs(userId: string, extra: Record<string, unknown> = {}): void {
  requireSupabaseSession.mockResolvedValue({ auth: { userId, accessToken: 't', ...extra }, error: null });
}

function apiKeyOf(userId: string): void {
  authenticatedAs(userId, { isApiKey: true, keyId: 'key-1' });
}

function signedOut(status = 401): void {
  requireSupabaseSession.mockResolvedValue({
    auth: null,
    error: NextResponse.json({ success: false, error: 'Authentication required.' }, { status }),
  });
}

function request(path: string, init?: { method?: string; body?: unknown; rawBody?: string; credentials?: boolean }): Request {
  const hasBody = init?.body !== undefined || init?.rawBody !== undefined;
  const headers: Record<string, string> = {};
  if (init?.credentials !== false) headers.authorization = 'Bearer pe_test';
  if (hasBody) headers['content-type'] = 'application/json';
  return new Request(`https://post-engineer.test${path}`, {
    method: init?.method ?? 'GET',
    headers,
    body: init?.rawBody ?? (init?.body === undefined ? undefined : JSON.stringify(init.body)),
  });
}

function slugContext(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function seedDb(seed: Parameters<typeof createFakeUserPromptsDb>[0] = []): FakeUserPromptsDb {
  const db = createFakeUserPromptsDb(seed);
  holder.db = db.client;
  return db;
}

function publicRow(owner: string, slug: string, title = 'Shared'): Record<string, unknown> {
  return { owner_id: owner, slug, title, body: 'Community text', visibility: 'public' };
}

beforeEach(() => {
  requireSupabaseSession.mockReset();
  applyRateLimit.mockClear();
  applyRateLimit.mockResolvedValue(null);
  seedDb();
});

describe('GET /api/prompts', () => {
  it('adds the caller own prompts, private ones included, and other users public prompts as community', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' },
      { owner_id: BOB, slug: 'bobs-private', title: 'Bobs private', body: 'b' },
      publicRow(BOB, 'bobs-shared', 'Bobs shared'),
    ]);
    authenticatedAs(ALICE);
    const response = await listPrompts(request('/api/prompts'));
    const body = (await response.json()) as { prompts: Array<Record<string, unknown>> };
    expect(ListPromptsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.prompts).toEqual([
      { slug: 'mine', title: 'Mine', source: 'own', visibility: 'private', kind: 'general', verified: false },
      { slug: 'bobs-shared', title: 'Bobs shared', source: 'community', visibility: 'public', kind: 'general', verified: false },
    ]);
    expect(JSON.stringify(body)).not.toContain('bobs-private');
    expect(JSON.stringify(body)).not.toContain('Community text');
  });

  it('marks a prompt Post Engineer verified, to signed-in and anonymous callers alike', async () => {
    const newer = new Date(Date.now() - 1000).toISOString();
    const older = new Date(Date.now() - 2000).toISOString();
    seedDb([
      { ...publicRow('00000000-0000-4000-8000-0000000000e1', 'daily-news', 'Daily news'), verified: true, created_at: newer },
      { ...publicRow(BOB, 'bobs-shared'), created_at: older },
    ]);
    for (const signedIn of [true, false]) {
      if (signedIn) authenticatedAs(ALICE);
      else signedOut();
      const response = await listPrompts(request('/api/prompts', { credentials: signedIn }));
      const body = (await response.json()) as { prompts: Array<{ slug: string; verified: boolean }> };
      expect(body.prompts.map((entry) => [entry.slug, entry.verified])).toEqual([
        ['daily-news', true],
        ['bobs-shared', false],
      ]);
      const detail = await getPrompt(request('/api/prompts/daily-news', { credentials: signedIn }), slugContext('daily-news'));
      expect(await detail.json()).toMatchObject({ prompt: { slug: 'daily-news', source: 'community', verified: true } });
    }
  });

  it('still shows a verified prompt with 200 newer unverified public prompts ahead of it (#1454)', async () => {
    const filler = Array.from({ length: 200 }, (_unused, index) => publicRow(BOB, `filler-${index}`, `Filler ${index}`));
    seedDb([
      { ...publicRow('00000000-0000-4000-8000-0000000000e1', 'daily-news', 'Daily news'), verified: true, created_at: '2020-01-01T00:00:00.000Z' },
      ...filler,
    ]);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request('/api/prompts?source=community'))).json()) as { prompts: Array<{ slug: string }> };
    expect(body.prompts[0]?.slug).toBe('daily-news');
    expect(body.prompts.map((entry) => entry.slug)).toContain('daily-news');
  });

  it('shows the caller own public prompt once, as own', async () => {
    seedDb([publicRow(ALICE, 'mine-shared', 'Mine shared')]);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request('/api/prompts'))).json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(body.prompts.filter((entry) => entry.slug === 'mine-shared')).toEqual([
      expect.objectContaining({ slug: 'mine-shared', source: 'own' }),
    ]);
  });

  it('hides a public prompt whose slug an own prompt already uses', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'clash', title: 'Own clash', body: 'a' },
      publicRow(BOB, 'clash', 'Community clash'),
    ]);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request('/api/prompts'))).json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(body.prompts.filter((entry) => entry.slug === 'clash')).toEqual([expect.objectContaining({ source: 'own' })]);
  });

  it('shows an API key the account private prompts, as own', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' }]);
    apiKeyOf(ALICE);
    const body = (await (await listPrompts(request('/api/prompts'))).json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(body.prompts.filter((entry) => entry.slug === 'mine')).toEqual([
      expect.objectContaining({ slug: 'mine', source: 'own' }),
    ]);
  });

  it('filters the list by search words across slug and title, case-insensitively', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'weekly-report', title: 'Weekly Report', body: 'a' },
      { owner_id: ALICE, slug: 'other', title: 'Other', body: 'b' },
    ]);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request('/api/prompts?q=WEEKLY%20report'))).json()) as { prompts: Array<{ slug: string }> };
    expect(body.prompts.map((entry) => entry.slug)).toEqual(['weekly-report']);
  });

  it('finds a prompt beyond the newest 200 because the search runs in the database before the cap', async () => {
    const filler = Array.from({ length: 205 }, (_, index) => ({
      owner_id: BOB,
      slug: `filler-${index}`,
      title: `Filler ${index}`,
      body: 'x',
      visibility: 'public' as const,
    }));
    const oldest = { owner_id: BOB, slug: 'needle-prompt', title: 'Needle', body: 'x', visibility: 'public' as const, created_at: '2020-01-01T00:00:00.000Z' };
    seedDb([oldest, ...filler]);
    authenticatedAs(ALICE);
    const everything = (await (await listPrompts(request('/api/prompts?source=community'))).json()) as { prompts: Array<{ slug: string }> };
    const searched = (await (await listPrompts(request('/api/prompts?q=needle'))).json()) as { prompts: Array<{ slug: string }> };
    expect(everything.prompts.map((entry) => entry.slug)).not.toContain('needle-prompt');
    expect(searched.prompts.map((entry) => entry.slug)).toEqual(['needle-prompt']);
  });

  it('keeps hiding a public prompt that an own prompt of the same slug shadows, even when the own prompt does not match the search or the source', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'shadowed', title: 'Alpha', body: 'a' },
      { owner_id: BOB, slug: 'shadowed', title: 'Beta words', body: 'b', visibility: 'public' },
    ]);
    authenticatedAs(ALICE);
    for (const path of ['/api/prompts?q=beta', '/api/prompts?source=community']) {
      const body = (await (await listPrompts(request(path))).json()) as { prompts: Array<{ slug: string }> };
      expect(body.prompts.map((entry) => entry.slug)).not.toContain('shadowed');
    }
  });

  it('reads only the lists the requested source needs', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' }, publicRow(BOB, 'theirs')]);
    authenticatedAs(ALICE);
    await listPrompts(request('/api/prompts?source=own'));
    expect(db.queries.some((query) => query.includes('eq visibility=public'))).toBe(false);
    db.queries.length = 0;
    await listPrompts(request('/api/prompts?source=community'));
    expect(db.queries.filter((query) => query.includes('eq owner_id=')).every((query) => query.startsWith('select slug '))).toBe(true);
  });

  it('filters the list by source', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' }, publicRow(BOB, 'theirs')]);
    authenticatedAs(ALICE);
    const own = (await (await listPrompts(request('/api/prompts?source=own'))).json()) as { prompts: Array<{ slug: string }> };
    const community = (await (await listPrompts(request('/api/prompts?source=community'))).json()) as { prompts: Array<{ slug: string }> };
    expect(own.prompts.map((entry) => entry.slug)).toEqual(['mine']);
    expect(community.prompts.map((entry) => entry.slug)).toEqual(['theirs']);
  });

  it('filters by kind in the database, combined with search and source', async () => {
    const db = seedDb([
      { owner_id: ALICE, slug: 'script-mine', title: 'Weekly Script', body: 'a', kind: 'script' },
      { owner_id: ALICE, slug: 'general-mine', title: 'Weekly Notes', body: 'a', kind: 'general' },
      { ...publicRow(BOB, 'script-theirs', 'Weekly Script'), kind: 'script' },
      { ...publicRow(BOB, 'video-theirs', 'Weekly Video'), kind: 'video' },
    ]);
    authenticatedAs(ALICE);
    const script = (await (await listPrompts(request('/api/prompts?kind=script'))).json()) as { prompts: Array<{ slug: string; kind: string }> };
    expect(script.prompts.map((entry) => entry.slug).sort()).toEqual(['script-mine', 'script-theirs']);
    expect(db.queries.some((query) => query.includes('eq kind=script'))).toBe(true);
    const ownScript = (await (await listPrompts(request('/api/prompts?kind=script&source=own&q=weekly'))).json()) as { prompts: Array<{ slug: string }> };
    expect(ownScript.prompts.map((entry) => entry.slug)).toEqual(['script-mine']);
    const communityScript = (await (await listPrompts(request('/api/prompts?kind=script&source=community'))).json()) as { prompts: Array<{ slug: string }> };
    expect(communityScript.prompts.map((entry) => entry.slug)).toEqual(['script-theirs']);
  });

  it('finds a kind match beyond the newest 200 because the kind filter runs in the database before the cap', async () => {
    const filler = Array.from({ length: 205 }, (_, index) => ({
      owner_id: BOB,
      slug: `filler-${index}`,
      title: `Filler ${index}`,
      body: 'x',
      visibility: 'public' as const,
      kind: 'general' as const,
    }));
    const oldest = {
      owner_id: BOB,
      slug: 'needle-script',
      title: 'Needle',
      body: 'x',
      visibility: 'public' as const,
      kind: 'script' as const,
      created_at: '2020-01-01T00:00:00.000Z',
    };
    seedDb([oldest, ...filler]);
    authenticatedAs(ALICE);
    const everything = (await (await listPrompts(request('/api/prompts?source=community'))).json()) as { prompts: Array<{ slug: string }> };
    const scripted = (await (await listPrompts(request('/api/prompts?source=community&kind=script'))).json()) as { prompts: Array<{ slug: string }> };
    expect(everything.prompts.map((entry) => entry.slug)).not.toContain('needle-script');
    expect(scripted.prompts.map((entry) => entry.slug)).toEqual(['needle-script']);
  });

  it('keeps hiding a community prompt whose slug an own prompt of another kind shadows', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'clash', title: 'Own clash', body: 'a', kind: 'video' },
      { ...publicRow(BOB, 'clash', 'Community clash'), kind: 'script' },
    ]);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request('/api/prompts?kind=script'))).json()) as { prompts: Array<{ slug: string }> };
    expect(body.prompts.map((entry) => entry.slug)).not.toContain('clash');
  });

  it('filters to the caller own prompts linked to the requested persona', async () => {
    const db = seedDb([
      { id: PROMPT_LINKED, owner_id: ALICE, slug: 'linked', title: 'Linked', body: 'a', kind: 'video' },
      { id: PROMPT_UNLINKED, owner_id: ALICE, slug: 'unlinked', title: 'Unlinked', body: 'b' },
      { id: PROMPT_BOB_LINKED, owner_id: BOB, slug: 'bob-linked', title: 'Bobs linked', body: 'c', visibility: 'public' },
      publicRow(BOB, 'bob-unlinked', 'Bobs unlinked'),
    ]);
    db.linkPromptPersona(PROMPT_LINKED, PERSONA);
    db.linkPromptPersona(PROMPT_BOB_LINKED, PERSONA);
    authenticatedAs(ALICE);
    const response = await listPrompts(request(`/api/prompts?personaId=${PERSONA}`));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { prompts: Array<Record<string, unknown>> };
    expect(ListPromptsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.prompts).toEqual([
      { slug: 'linked', title: 'Linked', source: 'own', visibility: 'private', kind: 'video', verified: false },
    ]);
    expect(JSON.stringify(body)).not.toContain('Bobs linked');
    expect(db.queries).toContain(`persona_prompts select prompt_id eq persona_id=${PERSONA}`);
  });

  it('returns no persona prompts when the persona filter asks for community prompts', async () => {
    const db = seedDb([
      { id: PROMPT_LINKED, owner_id: ALICE, slug: 'linked', title: 'Linked', body: 'a' },
      { id: PROMPT_BOB_LINKED, owner_id: BOB, slug: 'bob-linked', title: 'Bobs linked', body: 'b', visibility: 'public' },
    ]);
    db.linkPromptPersona(PROMPT_LINKED, PERSONA);
    db.linkPromptPersona(PROMPT_BOB_LINKED, PERSONA);
    authenticatedAs(ALICE);
    const body = (await (await listPrompts(request(`/api/prompts?personaId=${PERSONA}&source=community`))).json()) as { prompts: unknown[] };
    expect(body.prompts).toEqual([]);
    expect(db.queries.some((query) => query.startsWith('persona_prompts '))).toBe(false);
  });

  it('requires a signed-in caller and a valid persona id for the persona filter', async () => {
    const db = seedDb([{ id: PROMPT_LINKED, owner_id: ALICE, slug: 'linked', title: 'Linked', body: 'a' }]);
    db.linkPromptPersona(PROMPT_LINKED, PERSONA);
    authenticatedAs(ALICE);
    const invalid = await listPrompts(request('/api/prompts?personaId=not-a-uuid'));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'personaId' });
    signedOut();
    const anonymous = await listPrompts(request(`/api/prompts?personaId=${PERSONA}`, { credentials: false }));
    expect(anonymous.status).toBe(401);
    expect(db.queries).toEqual([]);
  });

  it('serves the persona filter to API keys like any signed-in caller', async () => {
    const db = seedDb([{ id: PROMPT_LINKED, owner_id: ALICE, slug: 'linked', title: 'Linked', body: 'a' }]);
    db.linkPromptPersona(PROMPT_LINKED, PERSONA);
    apiKeyOf(ALICE);
    const body = (await (await listPrompts(request(`/api/prompts?personaId=${PERSONA}`))).json()) as { prompts: Array<{ slug: string }> };
    expect(body.prompts.map((entry) => entry.slug)).toEqual(['linked']);
    expect(db.queries).toContain(`persona_prompts select prompt_id eq persona_id=${PERSONA}`);
  });

  it('rejects an unknown kind with 400 before reading the database', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await listPrompts(request('/api/prompts?kind=approved'));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'kind' });
    expect(db.queries).toEqual([]);
  });

  it('rejects an unknown source, an unknown parameter and an over-long query with 400 before reading the database', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    for (const path of ['/api/prompts?source=mine', '/api/prompts?source=official', '/api/prompts?sort=asc', `/api/prompts?q=${'x'.repeat(101)}`]) {
      const response = await listPrompts(request(path));
      expect(response.status).toBe(400);
    }
    expect(db.queries).toEqual([]);
  });

  it('shows an API key the account own public prompt once, as own', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine-shared', title: 'Mine shared', body: 'Community text', visibility: 'public' }]);
    apiKeyOf(ALICE);
    const body = (await (await listPrompts(request('/api/prompts'))).json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(body.prompts.filter((entry) => entry.slug === 'mine-shared')).toEqual([
      { slug: 'mine-shared', title: 'Mine shared', source: 'own', visibility: 'public', kind: 'general', verified: false },
    ]);
  });

  it('serves the public prompts to a caller with no credentials, limited by IP, and never a private one', async () => {
    seedDb([
      { owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'secret text' },
      publicRow(BOB, 'bobs-shared'),
    ]);
    signedOut();
    const response = await listPrompts(request('/api/prompts', { credentials: false }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { prompts: Array<{ slug: string; source: string }> };
    expect(body.prompts.map((entry) => entry.slug)).toContain('bobs-shared');
    expect(body.prompts.map((entry) => entry.slug)).toEqual(['bobs-shared']);
    expect(JSON.stringify(body)).not.toContain('mine');
    expect(applyRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'prompts-read' }));
  });

  it('serves the public prompts to a caller with no credentials asking only for own prompts', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'secret text' }, publicRow(BOB, 'bobs-shared')]);
    signedOut();
    const response = await listPrompts(request('/api/prompts?source=own', { credentials: false }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { prompts: Array<{ slug: string }> };
    expect(body.prompts).toEqual([]);
  });

  it('answers 401 to a caller whose API key is invalid instead of falling back to the public view', async () => {
    signedOut();
    expect((await listPrompts(request('/api/prompts'))).status).toBe(401);
  });

  it('passes a non-401 auth response through, such as an MCP version mismatch', async () => {
    signedOut(426);
    expect((await listPrompts(request('/api/prompts', { credentials: false }))).status).toBe(426);
  });

  it('returns the rate limit response when an anonymous caller is limited', async () => {
    signedOut();
    applyRateLimit.mockResolvedValueOnce(NextResponse.json({ success: false }, { status: 429 }) as never);
    expect((await listPrompts(request('/api/prompts', { credentials: false }))).status).toBe(429);
  });

  it('returns a logged 500 when the database read fails', async () => {
    const db = seedDb();
    db.failNext('XX000');
    authenticatedAs(ALICE);
    expect((await listPrompts(request('/api/prompts'))).status).toBe(500);
  });
});

describe('POST /api/prompts', () => {
  const valid = { title: 'Title', prompt: 'Body text' };

  it('creates a private prompt by default and returns it, with the slug derived from the title', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(response.status).toBe(201);
    const body: unknown = await response.json();
    expect(GetPromptResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      success: true,
      prompt: { slug: 'title', title: 'Title', source: 'own', visibility: 'private', kind: 'general', verified: false, prompt: 'Body text', body: 'Body text', versionId: db.versions[0]?.id, version: 1 },
    });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].owner_id).toBe(ALICE);
  });

  it('creates a public prompt in one call, with no review', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { ...valid, visibility: 'public' } }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ prompt: { visibility: 'public' } });
    expect(db.rows[0].visibility).toBe('public');
  });

  it('creates a prompt with the kind the caller sent, version included', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { ...valid, kind: 'script' } }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ prompt: { kind: 'script' } });
    expect(db.rows[0].kind).toBe('script');
    expect(db.versions[0]?.kind).toBe('script');
  });

  it('creates an old-client prompt without kind as general through the route adapter', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ prompt: { kind: 'general' } });
    expect(db.rows[0].kind).toBe('general');
  });

  it('returns 400 for an unknown kind without writing anything', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { ...valid, kind: 'approved' } }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'kind' });
    expect(db.rows).toEqual([]);
    expect(db.queries).toEqual([]);
  });

  it('derives the slug from the title, stripping accents', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { title: 'São Paulo!', prompt: 'P' } }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ prompt: { slug: 'sao-paulo' } });
    expect(db.rows[0].slug).toBe('sao-paulo');
  });

  it('numbers the slug when the derived one is already taken by the owner', async () => {
    const db = seedDb([
      { owner_id: ALICE, slug: 'title', title: 'Old', body: 'a' },
      { owner_id: ALICE, slug: 'title-2', title: 'Old 2', body: 'a' },
    ]);
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ prompt: { slug: 'title-3' } });
    expect(db.rows).toHaveLength(3);
  });

  it('returns 409 when every numbered slug candidate is already taken', async () => {
    const seed = Array.from({ length: 100 }, (_unused, index) => ({
      owner_id: ALICE,
      slug: index === 0 ? 'title' : `title-${index + 1}`,
      title: 'Old',
      body: 'a',
    }));
    const db = seedDb(seed);
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PROMPT_SLUG_TAKEN', error: 'Another public prompt already uses this prompt address.' });
    expect(db.rows).toHaveLength(100);
  });

  it('numbers a public slug when another user took it publicly, but lets a private one reuse it', async () => {
    seedDb([publicRow(BOB, 'title')]);
    authenticatedAs(ALICE);
    const privateResponse = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(privateResponse.status).toBe(201);
    expect(await privateResponse.json()).toMatchObject({ prompt: { slug: 'title', visibility: 'private' } });
    seedDb([publicRow(BOB, 'title')]);
    const publicResponse = await createPrompt(request('/api/prompts', { method: 'POST', body: { ...valid, visibility: 'public' } }));
    expect(publicResponse.status).toBe(201);
    expect(await publicResponse.json()).toMatchObject({ prompt: { slug: 'title-2', visibility: 'public' } });
  });

  it.each([
    ['an empty title', { ...valid, title: '' }, 'title'],
    ['an over-long title', { ...valid, title: 'x'.repeat(USER_PROMPT_LIMITS.title + 1) }, 'title'],
    ['an empty prompt', { ...valid, prompt: '' }, 'prompt'],
    ['an over-long prompt', { ...valid, prompt: 'x'.repeat(USER_PROMPT_LIMITS.prompt + 1) }, 'prompt'],
    ['an unknown visibility', { ...valid, visibility: 'approved' }, 'visibility'],
    ['an unknown field', { ...valid, owner_id: BOB }, undefined],
    ['a slug the caller tried to set', { ...valid, slug: 'my-prompt' }, undefined],
    ['a caller trying to verify its own prompt', { ...valid, verified: true }, undefined],
  ])('returns 400 for %s without writing anything', async (_label, body, field) => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body }));
    expect(response.status).toBe(400);
    if (field !== undefined) expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED', field });
    expect(db.rows).toEqual([]);
    expect(db.queries).toEqual([]);
  });

  it('returns 400 for a title with no letter or digit, before touching the database', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { title: '!!!', prompt: 'P' } }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'title' });
    expect(db.rows).toEqual([]);
    expect(db.queries).toEqual([]);
  });

  it('returns 400 for a body that is not JSON', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    expect((await createPrompt(request('/api/prompts', { method: 'POST', rawBody: '{nope' }))).status).toBe(400);
    expect(db.queries).toEqual([]);
  });

  it('answers 401 to a caller with no credentials before touching the database', async () => {
    const db = seedDb();
    signedOut();
    expect((await createPrompt(request('/api/prompts', { method: 'POST', body: valid, credentials: false }))).status).toBe(401);
    expect(db.queries).toEqual([]);
  });

  it('lets an API key create a prompt for its owner', async () => {
    const db = seedDb();
    apiKeyOf(ALICE);
    expect((await createPrompt(request('/api/prompts', { method: 'POST', body: valid }))).status).toBe(201);
    expect(db.rows).toHaveLength(1);
  });

  it('answers 409 PROMPT_LIMIT_REACHED instead of writing the 201st prompt (#1454)', async () => {
    const filler = Array.from({ length: 200 }, (_unused, index) => ({
      owner_id: ALICE,
      slug: `filler-${index}`,
      title: `Filler ${index}`,
      body: 'x',
    }));
    const db = seedDb(filler);
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PROMPT_LIMIT_REACHED' });
    expect(db.rows).toHaveLength(200);
  });

  it('answers 409 PROMPT_PUBLIC_LIMIT_REACHED instead of writing the 51st public prompt (#1454)', async () => {
    const filler = Array.from({ length: 50 }, (_unused, index) => publicRow(ALICE, `filler-${index}`, `Filler ${index}`));
    const db = seedDb(filler);
    authenticatedAs(ALICE);
    const response = await createPrompt(request('/api/prompts', { method: 'POST', body: { ...valid, visibility: 'public' } }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PROMPT_PUBLIC_LIMIT_REACHED' });
    expect(db.rows).toHaveLength(50);
  });

  it('applies the write rate limit to the caller', async () => {
    authenticatedAs(ALICE);
    await createPrompt(request('/api/prompts', { method: 'POST', body: valid }));
    expect(applyRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'prompts-write' }), ALICE);
  });
});

describe('GET /api/prompts/[slug]', () => {
  it('returns 401 without a valid API key and never reads the slug', async () => {
    const params = vi.fn();
    signedOut();
    const context = { get params(): Promise<{ slug: string }> { params(); return Promise.resolve({ slug: 'daily-news' }); } };
    const response = await getPrompt(request('/api/prompts/daily-news'), context);
    expect(response.status).toBe(401);
    expect(params).not.toHaveBeenCalled();
  });

  it('answers 404 for a slug that only lived in git before prompts moved to the database', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/daily-news'), slugContext('daily-news'));
    expect(response.status).toBe(404);
    expect(db.queries.length).toBeGreaterThan(0);
  });

  it.each([
    ['own private', 'mine', { owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'My own steps', visibility: 'private' as const }],
    ['own public', 'mine-pub', { owner_id: ALICE, slug: 'mine-pub', title: 'Mine pub', body: 'My own steps', visibility: 'public' as const }],
    ['community', 'theirs', { owner_id: BOB, slug: 'theirs', title: 'Theirs', body: 'My own steps', visibility: 'public' as const }],
  ])('serves a %s prompt as exactly its stored text, in both prompt and body', async (_label, slug, row) => {
    seedDb([row]);
    authenticatedAs(ALICE);
    const response = await getPrompt(request(`/api/prompts/${slug}`), slugContext(slug));
    expect(response.status).toBe(200);
    const body = GetPromptResponseSchema.parse(await response.json());
    expect(body.prompt.prompt).toBe('My own steps');
    expect(body.prompt.body).toBe('My own steps');
  });

  it('serves a public prompt to a caller with no credentials', async () => {
    seedDb([publicRow(BOB, 'bobs-shared')]);
    signedOut();
    const response = await getPrompt(request('/api/prompts/bobs-shared', { credentials: false }), slugContext('bobs-shared'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prompt: { slug: 'bobs-shared', source: 'community', visibility: 'public', prompt: 'Community text', body: 'Community text' } });
  });

  it('returns 404 to a caller with no credentials for a private prompt', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'secret text' }]);
    signedOut();
    const response = await getPrompt(request('/api/prompts/mine', { credentials: false }), slugContext('mine'));
    expect(response.status).toBe(404);
    expect(JSON.stringify(await response.json())).not.toContain('secret text');
  });

  it('decodes a percent-encoded slug before matching', async () => {
    seedDb([publicRow(BOB, 'daily-news')]);
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/daily%2Dnews'), slugContext('daily%2Dnews'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prompt: { slug: 'daily-news' } });
  });

  it('returns 400 on a malformed percent-encoding', async () => {
    authenticatedAs(ALICE);
    expect((await getPrompt(request('/api/prompts/%E0%A4%A'), slugContext('%E0%A4%A'))).status).toBe(400);
  });

  it('returns the caller own private prompt with its visibility', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'secret text' }]);
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/mine'), slugContext('mine'));
    expect(await response.json()).toMatchObject({ prompt: { slug: 'mine', source: 'own', visibility: 'private', prompt: 'secret text', body: 'secret text' } });
  });

  it('returns 404 for another owner private prompt, same as an unknown slug', async () => {
    seedDb([{ owner_id: BOB, slug: 'bobs', title: 'Bobs', body: 'secret text' }]);
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/bobs'), slugContext('bobs'));
    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body).toMatchObject({ code: 'PROMPT_NOT_FOUND' });
    expect(JSON.stringify(body)).not.toContain('secret text');
  });

  it('returns another owner public prompt as community', async () => {
    seedDb([publicRow(BOB, 'bobs-shared')]);
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/bobs-shared'), slugContext('bobs-shared'));
    expect(await response.json()).toMatchObject({ prompt: { slug: 'bobs-shared', source: 'community', visibility: 'public', prompt: 'Community text', body: 'Community text' } });
  });

  it('returns 404 for a slug that cannot be a prompt without querying the database', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    expect((await getPrompt(request('/api/prompts/Not%20A%20Slug'), slugContext('Not%20A%20Slug'))).status).toBe(404);
    expect(db.queries).toEqual([]);
  });

  it('returns 404 with the PROMPT_NOT_FOUND code for an unknown slug', async () => {
    authenticatedAs(ALICE);
    const response = await getPrompt(request('/api/prompts/nope'), slugContext('nope'));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ success: false, code: 'PROMPT_NOT_FOUND' });
  });

  it('serves the account private prompt to an API key, as own', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'secret text' }]);
    apiKeyOf(ALICE);
    const response = await getPrompt(request('/api/prompts/mine'), slugContext('mine'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prompt: { slug: 'mine', source: 'own', visibility: 'private' } });
  });
});

describe('PATCH /api/prompts/[slug]', () => {
  it('edits the supplied fields of the caller prompt and keeps the rest', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Old', body: 'old body' }]);
    authenticatedAs(ALICE);
    const response = await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { title: 'New', prompt: 'new body' } }), slugContext('mine'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prompt: { title: 'New', prompt: 'new body', body: 'new body', visibility: 'private' } });
    expect(db.rows[0]).toMatchObject({ title: 'New', body: 'new body' });
  });

  it('accepts a kind-only patch and versions it', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'T', body: 'a', kind: 'general' }]);
    authenticatedAs(ALICE);
    const response = await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { kind: 'video' } }), slugContext('mine'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prompt: { kind: 'video', body: 'a' } });
    expect(db.rows[0].kind).toBe('video');
    expect(db.versions).toHaveLength(2);
    expect(db.versions[1]).toMatchObject({ body: 'a', kind: 'video' });
  });

  it('names kind in the empty patch error and rejects an unknown kind', async () => {
    seedDb([{ owner_id: ALICE, slug: 'mine', title: 'T', body: 'a' }]);
    authenticatedAs(ALICE);
    const empty = await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: {} }), slugContext('mine'));
    expect(empty.status).toBe(400);
    expect(await empty.json()).toMatchObject({ error: expect.stringContaining('at least one of title, prompt, kind or visibility') });
    const invalid = await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { kind: 'approved' } }), slugContext('mine'));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: 'VALIDATION_FAILED', field: 'kind' });
  });

  it('makes a prompt public and private again with no review in between', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'T', body: 'a' }]);
    authenticatedAs(ALICE);
    const published = await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { visibility: 'public' } }), slugContext('mine'));
    expect(await published.json()).toMatchObject({ prompt: { visibility: 'public' } });
    expect(db.rows[0].visibility).toBe('public');
    await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { visibility: 'private' } }), slugContext('mine'));
    expect(db.rows[0].visibility).toBe('private');
  });

  it('keeps a public prompt public when its text changes', async () => {
    const db = seedDb([publicRow(ALICE, 'mine')]);
    authenticatedAs(ALICE);
    await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { prompt: 'changed' } }), slugContext('mine'));
    expect(db.rows[0]).toMatchObject({ visibility: 'public', body: 'changed' });
  });

  it('answers 409 PROMPT_PUBLIC_LIMIT_REACHED instead of making the 51st public prompt public (#1454)', async () => {
    const filler = Array.from({ length: 50 }, (_unused, index) => publicRow(ALICE, `filler-${index}`, `Filler ${index}`));
    const db = seedDb([...filler, { owner_id: ALICE, slug: 'candidate', title: 'Candidate', body: 'a' }]);
    authenticatedAs(ALICE);
    const response = await patchPrompt(request('/api/prompts/candidate', { method: 'PATCH', body: { visibility: 'public' } }), slugContext('candidate'));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PROMPT_PUBLIC_LIMIT_REACHED' });
    expect(db.rows.find((row) => row.slug === 'candidate')?.visibility).toBe('private');
  });

  it('returns 409 PROMPT_SLUG_TAKEN when another public prompt already owns the slug', async () => {
    const db = seedDb([publicRow(BOB, 'same'), { owner_id: ALICE, slug: 'same', title: 'Mine', body: 'a' }]);
    authenticatedAs(ALICE);
    const response = await patchPrompt(request('/api/prompts/same', { method: 'PATCH', body: { visibility: 'public' } }), slugContext('same'));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PROMPT_SLUG_TAKEN' });
    expect(db.rows[1].visibility).toBe('private');
  });

  it('returns 400 for an empty patch and for a field the caller may not set', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Old', body: 'old body' }]);
    authenticatedAs(ALICE);
    for (const body of [{}, { slug: 'renamed' }, { description: 'gone' }, { owner_id: BOB }, { visibility: 'approved' }, { verified: true }]) {
      expect((await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body }), slugContext('mine'))).status).toBe(400);
    }
    expect(db.queries).toEqual([]);
  });

  it('returns 404 and changes nothing for another owner prompt, even a public one', async () => {
    const db = seedDb([publicRow(BOB, 'bobs-shared', 'Bobs')]);
    authenticatedAs(ALICE);
    const response = await patchPrompt(request('/api/prompts/bobs-shared', { method: 'PATCH', body: { title: 'Mine now', prompt: 'hijacked' } }), slugContext('bobs-shared'));
    expect(response.status).toBe(404);
    expect(db.rows[0]).toMatchObject({ title: 'Bobs', body: 'Community text', owner_id: BOB });
  });

  it('answers 401 to a caller with no credentials without querying, and lets an API key edit', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Old', body: 'old' }]);
    signedOut();
    expect((await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { title: 'New' }, credentials: false }), slugContext('mine'))).status).toBe(401);
    expect(db.queries).toEqual([]);
    apiKeyOf(ALICE);
    expect((await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { title: 'New' } }), slugContext('mine'))).status).toBe(200);
    expect(db.rows[0].title).toBe('New');
  });
});

describe('DELETE /api/prompts/[slug]', () => {
  it('deletes the caller prompt', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' }]);
    authenticatedAs(ALICE);
    const response = await deletePrompt(request('/api/prompts/mine', { method: 'DELETE' }), slugContext('mine'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(db.rows).toEqual([]);
  });

  it('returns 404 and keeps another owner prompt, even a public one', async () => {
    const db = seedDb([publicRow(BOB, 'bobs-shared')]);
    authenticatedAs(ALICE);
    expect((await deletePrompt(request('/api/prompts/bobs-shared', { method: 'DELETE' }), slugContext('bobs-shared'))).status).toBe(404);
    expect(db.rows).toHaveLength(1);
  });

  it('answers 401 to a caller with no credentials keeping the prompt, and lets an API key delete', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'Mine', body: 'a' }]);
    signedOut();
    expect((await deletePrompt(request('/api/prompts/mine', { method: 'DELETE', credentials: false }), slugContext('mine'))).status).toBe(401);
    expect(db.rows).toHaveLength(1);
    apiKeyOf(ALICE);
    expect((await deletePrompt(request('/api/prompts/mine', { method: 'DELETE' }), slugContext('mine'))).status).toBe(200);
    expect(db.rows).toEqual([]);
  });
});

describe('database failures answer a logged 500, never a partial success', () => {
  const body = { title: 'T', prompt: 'P' };

  it('on create, update and delete', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'T', body: 'a' }]);
    authenticatedAs(ALICE);
    db.failNext('XX000');
    expect((await createPrompt(request('/api/prompts', { method: 'POST', body }))).status).toBe(500);
    db.failNext('XX000');
    expect((await patchPrompt(request('/api/prompts/mine', { method: 'PATCH', body: { title: 'New' } }), slugContext('mine'))).status).toBe(500);
    db.failNext('XX000');
    expect((await deletePrompt(request('/api/prompts/mine', { method: 'DELETE' }), slugContext('mine'))).status).toBe(500);
    expect(db.rows[0].title).toBe('T');
  });

  it('on reading one prompt, own or public', async () => {
    const db = seedDb([{ owner_id: ALICE, slug: 'mine', title: 'T', body: 'a' }]);
    authenticatedAs(ALICE);
    db.failNext('XX000');
    expect((await getPrompt(request('/api/prompts/mine'), slugContext('mine'))).status).toBe(500);
    signedOut();
    db.failNext('XX000');
    expect((await getPrompt(request('/api/prompts/mine', { credentials: false }), slugContext('mine'))).status).toBe(500);
  });

  it('on an unexpected error that is not a store error', async () => {
    holder.db = { from: (): never => { throw new Error('connection reset'); } };
    authenticatedAs(ALICE);
    const response = await listPrompts(request('/api/prompts'));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('connection reset');
  });

  it('returns 400 on a malformed percent-encoded slug for update and delete', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    expect((await patchPrompt(request('/api/prompts/%E0%A4%A', { method: 'PATCH', body: { title: 'T' } }), slugContext('%E0%A4%A'))).status).toBe(400);
    expect((await deletePrompt(request('/api/prompts/%E0%A4%A', { method: 'DELETE' }), slugContext('%E0%A4%A'))).status).toBe(400);
    expect(db.queries).toEqual([]);
  });

  it('returns 404 for a slug that cannot be a prompt on update and delete, without querying', async () => {
    const db = seedDb();
    authenticatedAs(ALICE);
    expect((await patchPrompt(request('/api/prompts/Bad%20Slug', { method: 'PATCH', body: { title: 'T' } }), slugContext('Bad%20Slug'))).status).toBe(404);
    expect((await deletePrompt(request('/api/prompts/Bad%20Slug', { method: 'DELETE' }), slugContext('Bad%20Slug'))).status).toBe(404);
    expect(db.queries).toEqual([]);
  });

  it('returns 404 when updating an unknown own prompt', async () => {
    seedDb();
    authenticatedAs(ALICE);
    expect((await patchPrompt(request('/api/prompts/nope', { method: 'PATCH', body: { title: 'T' } }), slugContext('nope'))).status).toBe(404);
  });
});
