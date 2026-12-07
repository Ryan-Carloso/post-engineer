import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '112_persona-bible.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { columns: Array<{ name: string; type: string; default: string | null; notNull: boolean }>; constraints: Record<string, string> }>;
};

describe('supabase/migrations/112_persona-bible.sql', () => {
  it('adds both columns idempotently as nullable with no default', () => {
    expect(sql).toContain('add column if not exists bible jsonb;');
    expect(sql).toContain('add column if not exists bible_updated_at timestamptz;');
    expect(sql).not.toMatch(/bible(_updated_at)? (jsonb|timestamptz)[^;]*(not null|default)/i);
  });

  it('guards the object check on pg_constraint', () => {
    expect(sql).toContain("conname = 'personas_bible_object_check'");
    expect(sql).toContain("check (bible is null or jsonb_typeof(bible) = 'object')");
  });

  it('never grants anything or touches another table', () => {
    expect(sql).not.toMatch(/\bgrant\b/i);
    expect(sql.match(/alter table (\S+)/g)?.every((statement) => statement === 'alter table public.personas')).toBe(true);
  });

  it('is listed in the migration README', () => {
    expect(readme).toContain('`migrations/112_persona-bible.sql`');
  });

  it('matches the schema snapshot', () => {
    const personas = snapshot.tables.personas;
    expect(personas.columns.find((column) => column.name === 'bible')).toEqual({ name: 'bible', type: 'jsonb', default: null, notNull: false });
    expect(personas.columns.find((column) => column.name === 'bible_updated_at')).toEqual({
      name: 'bible_updated_at',
      type: 'timestamp with time zone',
      default: null,
      notNull: false,
    });
    expect(personas.constraints.personas_bible_object_check).toContain("jsonb_typeof(bible) = 'object'");
  });
});
