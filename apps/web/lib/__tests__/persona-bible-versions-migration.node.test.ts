import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import {
  PERSONA_BIBLE_AUTHORS,
  PERSONA_BIBLE_EVIDENCE_MAX_POSTS,
  PERSONA_BIBLE_REASON_MAX_LENGTH,
} from '@/lib/contracts/persona-bible';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '147_persona-bible-versions.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<
    string,
    {
      rls: boolean;
      columns: Array<{ name: string; type: string; notNull: boolean }>;
      constraints: Record<string, string>;
      policies: Record<string, { cmd: string; qual: string | null }>;
    }
  >;
};
const SIGNATURE = 'public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer)';

describe('supabase/migrations/147_persona-bible-versions.sql', () => {
  it('creates the table idempotently and guards every constraint', () => {
    expect(sql).toContain('create table if not exists public.persona_bible_versions');
    for (const name of ['persona_id_fkey', 'version_check', 'bible_object_check', 'author_check', 'reason_check', 'evidence_check', 'restored_from_check', 'persona_version_key']) {
      expect(sql).toContain(`conname = 'persona_bible_versions_${name}'`);
    }
    expect(sql).toContain('on delete cascade');
    expect(sql).toContain('unique (persona_id, version)');
    expect(sql).toContain('bible jsonb not null');
  });

  it('matches the contract limits', () => {
    const authors = PERSONA_BIBLE_AUTHORS.map((author) => `'${author}'`).join(', ');
    expect(sql).toContain(`check (author in (${authors}))`);
    expect(sql).toContain(`check (reason is null or char_length(reason) between 1 and ${PERSONA_BIBLE_REASON_MAX_LENGTH})`);
    expect(sql).toContain(`cardinality(evidence_post_ids) between 1 and ${PERSONA_BIBLE_EVIDENCE_MAX_POSTS}`);
  });

  it('lets owners read their rows and nobody write through the client', () => {
    expect(sql).toContain('alter table public.persona_bible_versions enable row level security;');
    expect(sql).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('revoke all on table public.persona_bible_versions from anon, authenticated;');
    expect(sql.match(/grant [^;]+ on table [^;]+;/g)).toEqual(['grant select on table public.persona_bible_versions to authenticated;']);
  });

  it('saves the bible and the next version in one locked function for the service role only', () => {
    expect(sql).toContain('for update;');
    expect(sql).toContain('security definer');
    expect(sql).toContain('set search_path = public');
    expect(sql).toContain(`revoke execute on function ${SIGNATURE} from authenticated;`);
    expect(sql).toContain(`revoke execute on function ${SIGNATURE} from anon;`);
    expect(sql.match(/grant execute on function [^;]+;/g)).toEqual([`grant execute on function ${SIGNATURE} to service_role;`]);
    expect(sql).not.toMatch(/delete from public\.persona_bible_versions|update public\.persona_bible_versions/);
  });

  it('records a restore only from its own argument and skips a save identical to the newest version', () => {
    expect(sql).toContain('restored_from integer,');
    expect(sql).toContain('check (restored_from is null or (restored_from > 0 and restored_from < version))');
    expect(sql).toContain('p_restored_from integer');
    expect(sql).toContain("raise exception 'restored version not found' using errcode = 'PT400';");
    expect(sql).toContain('if p_restored_from is null and p_reason is null and p_evidence_post_ids is null and v_newest_version is not null and v_newest_bible = p_bible then');
    expect(sql).toContain('if v_current_bible is not distinct from p_bible then');
    expect(sql).not.toMatch(/rollback to v/);
  });

  it('backfills version 1 once for every persona with a bible', () => {
    expect(sql).toContain("select persona.id, persona.user_id, 1, persona.bible, 'owner', 'initial'");
    expect(sql).toContain('where persona.bible is not null');
    expect(sql).toContain('and not exists (');
  });

  it('is documented, checked in CI and in the snapshot', () => {
    expect(readme).toContain('`migrations/147_persona-bible-versions.sql`');
    expect(ci).toContain('scripts/db/check-persona-bible-versions.sql');
    const table = snapshot.tables.persona_bible_versions;
    expect(table?.rls).toBe(true);
    expect(table?.columns.map((column) => column.name)).toEqual([
      'id',
      'persona_id',
      'user_id',
      'version',
      'bible',
      'author',
      'reason',
      'evidence_post_ids',
      'restored_from',
      'created_at',
      'origin',
      'proposal_id',
    ]);
    expect(table?.columns.find((column) => column.name === 'evidence_post_ids')).toMatchObject({ type: 'uuid[]', notNull: false });
    expect(table?.policies.persona_bible_versions_select_own).toMatchObject({ cmd: 'r', qual: '(auth.uid() = user_id)' });
    expect(table?.constraints.persona_bible_versions_persona_version_key).toBe('UNIQUE (persona_id, version)');
    expect(table?.columns.find((column) => column.name === 'restored_from')).toMatchObject({ type: 'integer', notNull: false });
    expect(table?.constraints.persona_bible_versions_restored_from_check).toBe(
      'CHECK (((restored_from IS NULL) OR ((restored_from > 0) AND (restored_from < version))))',
    );
  });
});
