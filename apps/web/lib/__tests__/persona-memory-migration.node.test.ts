import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import { PERSONA_MEMORY_CONTENT_MAX_LENGTH, PERSONA_MEMORY_KINDS, PERSONA_MEMORY_SOURCE_MAX_LENGTH } from '@/lib/contracts/persona-memory';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '113_persona-memories.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { columns: Array<{ name: string; type: string; notNull: boolean }>; constraints: Record<string, string> }>;
};

describe('supabase/migrations/113_persona-memories.sql', () => {
  it('creates the table idempotently and guards every constraint', () => {
    expect(sql).toContain('create table if not exists public.persona_memories');
    for (const name of ['persona_id_fkey', 'kind_check', 'content_check', 'source_check']) {
      expect(sql).toContain(`conname = 'persona_memories_${name}'`);
    }
    expect(sql).toContain('on delete cascade');
  });

  it('matches the contract limits', () => {
    const kindList = PERSONA_MEMORY_KINDS.map((kind) => `'${kind}'`).join(', ');
    expect(sql).toContain(`check (kind in (${kindList}))`);
    expect(sql).toContain(`check (char_length(content) between 1 and ${PERSONA_MEMORY_CONTENT_MAX_LENGTH})`);
    expect(sql).toContain(`check (char_length(source) between 1 and ${PERSONA_MEMORY_SOURCE_MAX_LENGTH})`);
  });

  it('turns RLS on and never grants to browser roles', () => {
    expect(sql).toContain('alter table public.persona_memories enable row level security;');
    expect(sql).toContain('revoke all on table public.persona_memories from anon, authenticated;');
    expect(sql).not.toMatch(/\bgrant\b/i);
  });

  it('is documented, checked in CI and in the snapshot', () => {
    expect(readme).toContain('`migrations/113_persona-memories.sql`');
    expect(ci).toContain('scripts/db/check-persona-memories.sql');
    const columns = snapshot.tables.persona_memories?.columns.map((column) => column.name);
    expect(columns).toEqual(['id', 'persona_id', 'user_id', 'kind', 'content', 'source', 'pinned', 'created_at', 'updated_at']);
  });
});
