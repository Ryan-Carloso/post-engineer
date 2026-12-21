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
      if (r2.failNextMatch || (etag === null ? current !== undefined : current?.etag !== etag)) {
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
import {
  PersonalityStoreError,
  appendPersonaLearning,
  listPersonaPersonalityVersions,
  loadPersonaPersonality,
  loadPersonaPersonalityVersion,
  personalityMarkdownKey,
  personalityVersionKey,
  savePersonaPersonality,
  writePersonalityTestSummary,
} from '@/lib/persona-personality-store';

const USER = 'user-1';
const PERSONA = '11111111-1111-4111-8111-111111111111';
const WRITE = '22222222-2222-4222-8222-222222222222';

const state = {
  persona: { id: PERSONA, name: 'Ana', personality_version: null as number | null, personality_updated_at: null as string | null } as Record<string, unknown> | null,
  versions: [] as Array<Record<string, unknown>>,
  learningImports: [] as Array<Record<string, unknown>>,
};

function eqOf(call: FakeCall): Array<[string, unknown]> {
  return opArgs(call, 'eq').map((args) => [String(args[0]), args[1]]);
}

function matches(row: Record<string, unknown>, call: FakeCall): boolean {
  return eqOf(call).every(([column, value]) => row[column] === value);
}

function personaResult(call: FakeCall): FakeResult {
  if (!hasOp(call, 'update')) return { data: state.persona };
  const patch = opArgs(call, 'update')[0]?.[0] as Record<string, unknown>;
  if (state.persona !== null) Object.assign(state.persona, patch);
  return { data: state.persona };
}

function versionsResult(call: FakeCall): FakeResult {
  if (hasOp(call, 'insert')) {
    const row = opArgs(call, 'insert')[0]?.[0] as Record<string, unknown>;
    state.versions.push(row);
    return { data: row };
  }
  if (hasOp(call, 'update')) return { data: null };
  const rows = state.versions.filter((row) => matches(row, call));
  const before = opArgs(call, 'lt')[0]?.[1];
  const filtered = before === undefined ? rows : rows.filter((row) => Number(row.version) < Number(before));
  const limit = opArgs(call, 'limit')[0]?.[0] as number | undefined;
  const ordered = [...filtered].sort((a, b) => Number(b.version) - Number(a.version)).slice(0, limit ?? 100);
  if (hasOp(call, 'maybeSingle') || hasOp(call, 'single')) return { data: ordered[0] ?? null };
  return { data: ordered };
}

function resolver(call: FakeCall): FakeResult {
  if (call.table === 'personas') return personaResult(call);
  if (call.table === 'persona_personality_versions') return versionsResult(call);
  if (call.table === 'persona_learning_import') {
    return { data: hasOp(call, 'delete') ? null : state.learningImports };
  }
  return { data: null };
}

function client(): SupabaseClient {
  return fakeSupabase(resolver).client as unknown as SupabaseClient;
}

beforeEach(() => {
  r2.objects.clear();
  r2.counter = 0;
  r2.failNextMatch = false;
  state.persona = { id: PERSONA, name: 'Ana', personality_version: null, personality_updated_at: null };
  state.versions = [];
  state.learningImports = [];
});

describe('persona personality store', () => {
  it('loads a missing persona as null and an empty personality as the title', async () => {
    await expect(loadPersonaPersonality(client(), USER, PERSONA)).resolves.toEqual({ name: 'Ana', markdown: '# Personality\n', version: null, updatedAt: null });
    state.persona = null;
    await expect(loadPersonaPersonality(client(), USER, PERSONA)).resolves.toBeNull();
  });

  it('saves an immutable version, moves the current object and is idempotent by writeId', async () => {
    const saved = await savePersonaPersonality({
      supabase: client(),
      userId: USER,
      personaId: PERSONA,
      markdown: '# Personality\n\n## Tone\n\ncalm\n',
      author: 'owner',
      reason: 'initial',
      evidencePostIds: null,
      restoredFrom: null,
      writeId: WRITE,
    });
    expect(saved.version).toBe(1);
    expect(r2.objects.get(personalityMarkdownKey(USER, PERSONA))?.text).toBe('# Personality\n\n## Tone\n\ncalm\n');
    expect(r2.objects.get(personalityVersionKey(USER, PERSONA, 1))?.text).toBe('# Personality\n\n## Tone\n\ncalm\n');
    expect(state.versions).toHaveLength(1);
    expect(state.persona?.personality_version).toBe(1);

    const retry = await savePersonaPersonality({
      supabase: client(),
      userId: USER,
      personaId: PERSONA,
      markdown: '# Personality\n\n## Tone\n\nchanged\n',
      author: 'owner',
      reason: null,
      evidencePostIds: null,
      restoredFrom: null,
      writeId: WRITE,
    });
    expect(retry.version).toBe(1);
    expect(retry.markdown).toBe('# Personality\n\n## Tone\n\ncalm\n');
    expect(state.versions).toHaveLength(1);
  });

  it('reports a version conflict with the current version', async () => {
    await savePersonaPersonality({ supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\ncalm\n', author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: WRITE });
    await expect(savePersonaPersonality({
      supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\nnew\n', author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: '33333333-3333-4333-8333-333333333333', expectedVersion: null,
    })).rejects.toMatchObject({ code: 'conflict', currentVersion: 1 });
  });

  it('reports a CAS conflict when the current object changed between read and write', async () => {
    await savePersonaPersonality({ supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\ncalm\n', author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: WRITE });
    r2.failNextMatch = true;
    await expect(savePersonaPersonality({
      supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\nnew\n', author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: '33333333-3333-4333-8333-333333333333',
    })).rejects.toBeInstanceOf(PersonalityStoreError);
    expect(r2.objects.has(personalityVersionKey(USER, PERSONA, 2))).toBe(false);
  });

  it('lists versions newest first and reports a missing version', async () => {
    await savePersonaPersonality({ supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\none\n', author: 'owner', reason: 'one', evidencePostIds: null, restoredFrom: null, writeId: WRITE });
    await savePersonaPersonality({ supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\ntwo\n', author: 'agent', reason: 'two', evidencePostIds: null, restoredFrom: null, writeId: '33333333-3333-4333-8333-333333333333' });
    const page = await listPersonaPersonalityVersions(client(), { personaId: PERSONA, userId: USER, limit: 1, before: null });
    expect(page.versions.map((item) => item.version)).toEqual([2]);
    expect(page.versions[0]?.markdown).toBe('# Personality\n\n## Tone\n\ntwo\n');
    expect(page.nextBefore).toBe(2);
    await expect(loadPersonaPersonalityVersion(client(), USER, PERSONA, 9)).rejects.toMatchObject({ code: 'version_not_found' });
  });

  it('writes an idempotent test summary object', async () => {
    const key = await writePersonalityTestSummary(USER, PERSONA, '2026-12', 'hook', 'test-1', '# hook test\n');
    expect(r2.objects.get(key)?.text).toBe('# hook test\n');
    await expect(writePersonalityTestSummary(USER, PERSONA, '2026-12', 'hook', 'test-1', '# hook test\n')).resolves.toBe(key);
  });
});


describe('persona personality Learnings', () => {
  it('imports legacy memories into the Learnings section once', async () => {
    state.learningImports = [
      { content: 'Never talk politics.\nKeep it simple.', pinned: true, created_at: '2026-12-01T10:00:00Z' },
    ];
    const loaded = await loadPersonaPersonality(client(), USER, PERSONA);
    expect(loaded?.markdown).toContain('## Learnings');
    expect(loaded?.markdown).toContain('- [2026-12-01] [pinned] Never talk politics. Keep it simple.');
    expect(state.versions[0]).toMatchObject({ author: 'migration', version: 1 });
  });

  it('appends a dated learning item as a new version and dedupes by key', async () => {
    const base = await savePersonaPersonality({
      supabase: client(), userId: USER, personaId: PERSONA, markdown: '# Personality\n\n## Tone\n\ncalm\n',
      author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: WRITE,
    });
    expect(base.version).toBe(1);
    const outcome = await appendPersonaLearning({
      supabase: client(), userId: USER, personaId: PERSONA,
      content: 'A/B test 44444444-4444-4444-8444-444444444444 finished: clear.\nHypothesis: hooks',
      pinned: true,
      dedupeKey: 'A/B test 44444444-4444-4444-8444-444444444444',
      reason: 'A/B test 44444444-4444-4444-8444-444444444444 learning',
      date: '2026-12-20',
    });
    expect(outcome).toEqual({ kind: 'recorded', consolidationVersion: null, version: 2 });
    const current = await loadPersonaPersonality(client(), USER, PERSONA);
    expect(current?.markdown).toContain('## Tone\n\ncalm');
    expect(current?.markdown).toContain('- [2026-12-20] [pinned] A/B test 44444444-4444-4444-8444-444444444444 finished: clear. Hypothesis: hooks');
    const duplicate = await appendPersonaLearning({
      supabase: client(), userId: USER, personaId: PERSONA,
      content: 'A/B test 44444444-4444-4444-8444-444444444444 finished: clear.',
      pinned: true,
      dedupeKey: 'A/B test 44444444-4444-4444-8444-444444444444',
      reason: 'same test',
    });
    expect(duplicate).toEqual({ kind: 'already_recorded' });
  });

  it('saves a consolidation version before appending at the cap and keeps pinned items', async () => {
    const items = [
      '[2026-01-01] stale manual note without evidence',
      ...Array.from({ length: 39 }, (_, index) => `[2026-01-${String(index + 2).padStart(2, '0')}] [pinned] A/B test 00000000-0000-4000-8000-${String(index).padStart(12, '0')} finished: clear.`),
    ];
    const bullets = items.map((item) => ['-', item].join(' ')).join('\n');
    await savePersonaPersonality({
      supabase: client(), userId: USER, personaId: PERSONA,
      markdown: ['# Personality', '', '## Learnings', '', bullets, ''].join('\n'),
      author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: WRITE,
    });
    const outcome = await appendPersonaLearning({
      supabase: client(), userId: USER, personaId: PERSONA,
      content: 'A/B test 44444444-4444-4444-8444-444444444444 finished: clear.',
      pinned: true,
      dedupeKey: 'A/B test 44444444-4444-4444-8444-444444444444',
      reason: 'new learning',
      date: '2026-12-20',
    });
    expect(outcome).toMatchObject({ kind: 'recorded', consolidationVersion: 2, version: 3 });
    expect(state.versions.map((row) => row.reason)).toEqual([null, 'consolidation', 'new learning']);
    const current = await loadPersonaPersonality(client(), USER, PERSONA);
    expect(current?.markdown).not.toContain('stale manual note');
    expect(current?.markdown).toContain('A/B test 44444444-4444-4444-8444-444444444444');
  });

  it('fails with learnings_full when the cap is all pinned and cannot be reduced', async () => {
    const items = Array.from({ length: 40 }, (_, index) => `[2026-01-${String(index + 1).padStart(2, '0')}] [pinned] A/B test 00000000-0000-4000-8000-${String(index).padStart(12, '0')} finished: clear.`);
    const bullets = items.map((item) => ['-', item].join(' ')).join('\n');
    await savePersonaPersonality({
      supabase: client(), userId: USER, personaId: PERSONA,
      markdown: ['# Personality', '', '## Learnings', '', bullets, ''].join('\n'),
      author: 'owner', reason: null, evidencePostIds: null, restoredFrom: null, writeId: WRITE,
    });
    await expect(appendPersonaLearning({
      supabase: client(), userId: USER, personaId: PERSONA,
      content: 'A/B test 44444444-4444-4444-8444-444444444444 finished: clear.',
      pinned: true,
      dedupeKey: 'A/B test 44444444-4444-4444-8444-444444444444',
      reason: 'new learning',
    })).resolves.toEqual({ kind: 'learnings_full', consolidationVersion: null });
    expect(state.versions).toHaveLength(1);
  });
});
