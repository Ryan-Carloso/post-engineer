import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn(async () => null) };
});
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => ({ capture: vi.fn(), captureAs: vi.fn(), captureException: vi.fn(), captureExceptionAs: vi.fn() })) }));

const r2 = vi.hoisted(() => ({ objects: new Map<string, { text: string; etag: string }>() }));
vi.mock('@/lib/storage/r2-objects', () => {
  class R2PreconditionFailedError extends Error {
    constructor(readonly operation: string, readonly status: number) { super(`R2 ${operation} failed: HTTP ${status}`); }
  }
  const decode = (body: Uint8Array) => new TextDecoder().decode(body);
  return {
    R2PreconditionFailedError,
    getR2ObjectText: vi.fn(async (key: string) => r2.objects.get(key) ?? null),
    putR2ObjectIfAbsent: vi.fn(async (key: string, body: Uint8Array) => {
      if (r2.objects.has(key)) throw new R2PreconditionFailedError('conditional upload', 412);
      r2.objects.set(key, { text: decode(body), etag: `"${r2.objects.size + 1}"` });
      return { etag: `"${r2.objects.size}"` };
    }),
    putR2ObjectIfMatch: vi.fn(async (key: string, body: Uint8Array) => {
      r2.objects.set(key, { text: decode(body), etag: `"${r2.objects.size + 2}"` });
      return { etag: `"${r2.objects.size}"` };
    }),
    deleteR2Object: vi.fn(async (key: string) => { r2.objects.delete(key); }),
  };
});

import { GET as listSkills, POST as createSkill } from '../route';
import { GET as getSkill, PATCH as updateSkill } from '../[slug]/route';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { CALLER_RATE_LIMITS, RATE_LIMITS, applyRateLimit } from '@/lib/rate-limit';
import { PersonaSkillResponseSchema, ListPersonaSkillsResponseSchema, parsePersonaSkillMarkdown } from '@/lib/contracts/persona-skills';
import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '../../__tests__/fake-supabase';

const USER_ID = 'user-uuid-1';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const MARKDOWN = '# Product review\n\nUse when reviewing a product\n\n---\n\nMention three concrete facts.\n';
const state = { owned: true, skills: [] as Array<Record<string, unknown>> };

function matches(row: Record<string, unknown>, call: FakeCall): boolean {
  return opArgs(call, 'eq').every((args) => row[String(args[0])] === args[1]);
}

function resolver(call: FakeCall): FakeResult {
  if (call.table === 'personas') return { data: state.owned ? { id: PERSONA_ID } : null };
  if (call.table === 'persona_skill_import') return { data: [] };
  if (call.table !== 'persona_skills') return { data: null };
  if (hasOp(call, 'insert')) {
    const row = { ...(opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>) };
    if (state.skills.some((existing) => existing.slug === row.slug)) return { error: { code: '23505', message: 'duplicate' } };
    state.skills.push(row);
    return { data: row };
  }
  if (hasOp(call, 'update')) {
    const row = state.skills.find((candidate) => matches(candidate, call));
    if (row === undefined) return { data: null };
    Object.assign(row, opArgs(call, 'update')[0]?.[0] as Record<string, unknown>);
    return { data: { ...row } };
  }
  const rows = state.skills.filter((row) => matches(row, call));
  if (hasOp(call, 'maybeSingle') || hasOp(call, 'single')) return { data: rows[0] ?? null };
  return { data: rows };
}

function setup() {
  const { client } = fakeSupabase(resolver);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 'token' }, error: null } as never);
}

function getRequest(query: string): Request {
  return new Request(`http://localhost/api/persona/skills${query}`);
}

function writeRequest(url: string, method: 'POST' | 'PATCH', body: unknown): Request {
  return new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

beforeEach(() => {
  vi.clearAllMocks();
  r2.objects.clear();
  state.owned = true;
  state.skills = [];
  setup();
});

describe('GET /api/persona/skills', () => {
  it('lists summaries without bodies and uses the caller read limit', async () => {
    await createSkill(writeRequest('/api/persona/skills', 'POST', { personaId: PERSONA_ID, slug: 'product-review', markdown: MARKDOWN }));
    const res = await listSkills(getRequest(`?personaId=${PERSONA_ID}`));
    expect(res.status).toBe(200);
    const body = ListPersonaSkillsResponseSchema.parse(await res.json());
    expect(body.skills[0]).toMatchObject({ slug: 'product-review', name: 'Product review', version: 1 });
    expect(body.skills[0]).not.toHaveProperty('markdown');
    expect(useRateLimitProfile()).toBe(CALLER_RATE_LIMITS.personaSkills.browser);
  });

  it('answers 401 without a session, 403 for a scoped key outside scope, 404 for an unknown persona and 400 for a bad query', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: NextResponse.json({ success: false }, { status: 401 }) } as never);
    expect((await listSkills(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(401);
    setup();
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, isApiKey: true, personaIds: [OTHER_PERSONA_ID] }, error: null } as never);
    expect((await listSkills(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(403);
    setup();
    state.owned = false;
    expect((await listSkills(getRequest(`?personaId=${PERSONA_ID}`))).status).toBe(404);
    expect((await listSkills(getRequest(''))).status).toBe(400);
  });
});

describe('POST /api/persona/skills and GET/PATCH /api/persona/skills/[slug]', () => {
  it('creates, reads and updates a skill with parsed markdown and returns the route errors', async () => {
    const created = await createSkill(writeRequest('/api/persona/skills', 'POST', { personaId: PERSONA_ID, slug: 'product-review', markdown: MARKDOWN }));
    expect(created.status).toBe(201);
    const createdBody = PersonaSkillResponseSchema.parse(await created.json());
    expect(createdBody.skill.markdown).toBe(MARKDOWN);
    expect(parsePersonaSkillMarkdown(createdBody.skill.markdown).ok).toBe(true);

    const duplicate = await createSkill(writeRequest('/api/persona/skills', 'POST', { personaId: PERSONA_ID, slug: 'product-review', markdown: MARKDOWN }));
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()) as { code: string }).toMatchObject({ code: 'PERSONA_SKILL_SLUG_TAKEN' });

    const invalid = await createSkill(writeRequest('/api/persona/skills', 'POST', { personaId: PERSONA_ID, slug: 'product-review', markdown: 'bad' }));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()) as { error: string }).toMatchObject({ error: expect.stringContaining('markdown:') });

    const read = await getSkill(getRequest(`/product-review?personaId=${PERSONA_ID}`), params('product-review'));
    expect(read.status).toBe(200);
    expect(PersonaSkillResponseSchema.parse(await read.json()).skill.slug).toBe('product-review');

    const updated = await updateSkill(writeRequest('/api/persona/skills/product-review', 'PATCH', { personaId: PERSONA_ID, markdown: MARKDOWN.replace('three', 'four') }), params('product-review'));
    expect(updated.status).toBe(200);
    expect(PersonaSkillResponseSchema.parse(await updated.json()).skill.version).toBe(2);

    const missing = await getSkill(getRequest(`/missing?personaId=${PERSONA_ID}`), params('missing'));
    expect(missing.status).toBe(404);
    expect((await missing.json()) as { code: string }).toMatchObject({ code: 'PERSONA_SKILL_NOT_FOUND' });
    expect((await getSkill(getRequest(`/Bad%20Slug?personaId=${PERSONA_ID}`), params('Bad Slug'))).status).toBe(400);
    expect((await updateSkill(writeRequest('/api/persona/skills/missing', 'PATCH', { personaId: PERSONA_ID, markdown: MARKDOWN }), params('missing'))).status).toBe(404);
    expect(useRateLimitProfile()).toBe(RATE_LIMITS.personaWrite);
  });
});

function useRateLimitProfile(): unknown {
  return vi.mocked(applyRateLimit).mock.calls.at(-1)?.[1];
}
