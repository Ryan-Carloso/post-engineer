import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

const r2 = vi.hoisted(() => ({
  objects: new Map<string, { text: string; etag: string }>(),
  counter: 0,
  failNextMatch: false,
}));

vi.mock('@/lib/storage/r2-objects', () => {
  class R2PreconditionFailedError extends Error {
    constructor(readonly operation: string, readonly status: number) {
      super(`R2 ${operation} failed: HTTP ${status}`);
    }
  }
  const decode = (body: Uint8Array) => new TextDecoder().decode(body);
  return {
    R2PreconditionFailedError,
    getR2ObjectText: vi.fn(async (key: string) => r2.objects.get(key) ?? null),
    putR2ObjectIfAbsent: vi.fn(async (key: string, body: Uint8Array) => {
      if (r2.objects.has(key)) throw new R2PreconditionFailedError('conditional upload', 412);
      const etag = `"${++r2.counter}"`;
      r2.objects.set(key, { text: decode(body), etag });
      return { etag };
    }),
    putR2ObjectIfMatch: vi.fn(async (key: string, body: Uint8Array, _type: string, etag: string | null) => {
      const current = r2.objects.get(key);
      if (r2.failNextMatch || current?.etag !== etag) {
        r2.failNextMatch = false;
        throw new R2PreconditionFailedError('conditional upload', 412);
      }
      const next = `"${++r2.counter}"`;
      r2.objects.set(key, { text: decode(body), etag: next });
      return { etag: next };
    }),
    deleteR2Object: vi.fn(async (key: string) => { r2.objects.delete(key); }),
  };
});

import { fakeSupabase, hasOp, opArgs, type FakeCall, type FakeResult } from '@/app/api/persona/__tests__/fake-supabase';
import { PERSONA_SKILLS_MAX_PER_PERSONA, parsePersonaSkillMarkdown } from '@/lib/contracts/persona-skills';
import {
  PersonaSkillStoreError,
  createPersonaSkill,
  getPersonaSkill,
  listPersonaSkills,
  personaSkillKey,
  updatePersonaSkill,
} from '@/lib/persona-skills-store';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const MARKDOWN = '# Product review\n\nUse when reviewing a product\n\n---\n\nMention three concrete facts.\n';
const UPDATED = '# Product review\n\nUse when reviewing a product\n\n---\n\nMention four concrete facts.\n';

const state = {
  personaOwned: true,
  skills: [] as Array<Record<string, unknown>>,
  imports: [] as Array<Record<string, unknown>>,
};

function matches(row: Record<string, unknown>, call: FakeCall): boolean {
  return opArgs(call, 'eq').every((args) => row[String(args[0])] === args[1]);
}

function insertSkill(call: FakeCall): FakeResult {
  const row = { ...(opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>) };
  if (state.skills.some((existing) => existing.persona_id === row.persona_id && existing.slug === row.slug)) {
    return { error: { code: '23505', message: 'duplicate' } };
  }
  state.skills.push(row);
  return { data: row };
}

function updateSkill(call: FakeCall): FakeResult {
  const patch = opArgs(call, 'update')[0]?.[0] as Record<string, unknown>;
  const row = state.skills.find((candidate) => matches(candidate, call));
  if (row === undefined) return { data: null };
  Object.assign(row, patch);
  return { data: { ...row } };
}

function selectSkills(call: FakeCall): FakeResult {
  const rows = state.skills.filter((row) => matches(row, call));
  if (hasOp(call, 'maybeSingle') || hasOp(call, 'single')) return { data: rows[0] ?? null };
  const ordered = [...rows].sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
  const limit = opArgs(call, 'limit')[0]?.[0] as number | undefined;
  return { data: limit === undefined ? ordered : ordered.slice(0, limit) };
}

function resolver(call: FakeCall): FakeResult {
  if (call.table === 'personas') return { data: state.personaOwned ? { id: PERSONA } : null };
  if (call.table === 'persona_skill_import') {
    if (hasOp(call, 'delete')) { state.imports = []; return { data: null }; }
    return { data: state.imports };
  }
  if (call.table !== 'persona_skills') return { data: null };
  if (hasOp(call, 'insert')) return insertSkill(call);
  if (hasOp(call, 'update')) return updateSkill(call);
  return selectSkills(call);
}

function client(): SupabaseClient {
  return fakeSupabase(resolver).client as unknown as SupabaseClient;
}

beforeEach(() => {
  r2.objects.clear();
  r2.counter = 0;
  r2.failNextMatch = false;
  state.personaOwned = true;
  state.skills = [];
  state.imports = [];
});

describe('persona skills store', () => {
  it('migrates legacy linked prompts to skills/<slug>.md once and lists them without bodies', async () => {
    state.imports = [{ slug: 'product-review', name: 'Product review', description: 'Product review', body: 'Mention three facts.', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }];
    const skills = await listPersonaSkills(client(), USER, PERSONA);
    expect(skills).toEqual([
      { slug: 'product-review', name: 'Product review', description: 'Product review', version: 1, updatedAt: '2026-12-02T00:00:00Z' },
    ]);
    expect(skills?.[0]).not.toHaveProperty('markdown');
    expect(r2.objects.get(personaSkillKey(USER, PERSONA, 'product-review'))?.text).toContain('Mention three facts.');
    expect(state.imports).toEqual([]);
    expect(state.skills).toHaveLength(1);
  });

  it('creates a skill, refuses invalid markdown, duplicate slugs and the per-persona cap', async () => {
    await expect(createPersonaSkill(client(), USER, PERSONA, 'bad slug', MARKDOWN)).rejects.toMatchObject({ code: 'invalid' });
    await expect(createPersonaSkill(client(), USER, PERSONA, 'demo', 'not a skill')).rejects.toMatchObject({ code: 'invalid' });
    const created = await createPersonaSkill(client(), USER, PERSONA, 'product-review', MARKDOWN);
    expect(created).toMatchObject({ slug: 'product-review', name: 'Product review', description: 'Use when reviewing a product', version: 1 });
    expect(parsePersonaSkillMarkdown(created.markdown).ok).toBe(true);
    await expect(createPersonaSkill(client(), USER, PERSONA, 'product-review', MARKDOWN)).rejects.toMatchObject({ code: 'slug_taken' });
    state.skills = Array.from({ length: PERSONA_SKILLS_MAX_PER_PERSONA }, (_, index) => ({
      persona_id: PERSONA, user_id: USER, slug: `skill-${index}`, name: `Skill ${index}`, description: 'd', version: 1, updated_at: '2026-12-01T00:00:00Z',
    }));
    await expect(createPersonaSkill(client(), USER, PERSONA, 'one-more', MARKDOWN)).rejects.toMatchObject({ code: 'limit' });
  });

  it('gets one skill with its full markdown and updates it with compare-and-swap, bumping the version', async () => {
    await createPersonaSkill(client(), USER, PERSONA, 'product-review', MARKDOWN);
    const loaded = await getPersonaSkill(client(), USER, PERSONA, 'product-review');
    expect(loaded?.markdown).toBe(MARKDOWN);
    const updated = await updatePersonaSkill(client(), USER, PERSONA, 'product-review', UPDATED);
    expect(updated).toMatchObject({ version: 2 });
    expect(r2.objects.get(personaSkillKey(USER, PERSONA, 'product-review'))?.text).toBe(UPDATED);
    r2.failNextMatch = true;
    await expect(updatePersonaSkill(client(), USER, PERSONA, 'product-review', MARKDOWN)).rejects.toMatchObject({ code: 'conflict' });
    await expect(updatePersonaSkill(client(), USER, PERSONA, 'missing', MARKDOWN)).rejects.toMatchObject({ code: 'not_found' });
    await expect(getPersonaSkill(client(), USER, PERSONA, 'missing')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('returns not_found for a persona the caller does not own', async () => {
    state.personaOwned = false;
    await expect(listPersonaSkills(client(), USER, PERSONA)).resolves.toBeNull();
    await expect(createPersonaSkill(client(), USER, PERSONA, 'product-review', MARKDOWN)).rejects.toBeInstanceOf(PersonaSkillStoreError);
    await expect(getPersonaSkill(client(), USER, PERSONA, 'product-review')).resolves.toBeNull();
  });
});
