import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import {
  THUMBNAIL_BACKGROUNDS,
  THUMBNAIL_EXPRESSIONS,
  THUMBNAIL_FACES,
  THUMBNAIL_TAG_FLAGS,
  THUMBNAIL_TAG_KEYS,
  THUMBNAIL_TAG_SOURCES,
  THUMBNAIL_TEXT_LENGTHS,
} from '@/lib/contracts/thumbnail-tags';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '149_post-thumbnail-tags.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { rls: boolean; columns: Array<{ name: string; notNull: boolean }>; policies: Record<string, { cmd: string }> }>;
};
const WRITE_FUNCTION = 'set_post_thumbnail_tags(uuid, uuid, jsonb, text)';

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

describe('supabase/migrations/149_post-thumbnail-tags.sql', () => {
  it('keeps one tag row per post that goes with the post and its owner', () => {
    expect(sql).toContain('create table if not exists public.post_thumbnail_tags');
    expect(sql).toContain('scheduled_post_id uuid primary key');
    expect(sql).toContain('references public.scheduled_posts(id) on delete cascade');
    expect(sql).toContain('foreign key (user_id) references public.user_profiles(id) on delete cascade');
  });

  it('checks the stored tags against the exact vocabulary of the contract', () => {
    expect(sql).toContain(`(p_tags - array[${quoted(THUMBNAIL_TAG_KEYS)}]) = '{}'::jsonb`);
    expect(sql).toContain(`p_tags->>'face' in (${quoted(THUMBNAIL_FACES)})`);
    expect(sql).toContain(`p_tags->>'expression' in (${quoted(THUMBNAIL_EXPRESSIONS)})`);
    expect(sql).toContain(`p_tags->>'text' in (${quoted(THUMBNAIL_TEXT_LENGTHS)})`);
    expect(sql).toContain(`p_tags->>'background' in (${quoted(THUMBNAIL_BACKGROUNDS)})`);
    for (const flag of THUMBNAIL_TAG_FLAGS) expect(sql).toContain(`jsonb_typeof(p_tags->'${flag}') = 'boolean'`);
    expect(sql).toContain(`((p_tags->>'face' = 'none') = (p_tags->>'expression' = 'none'))`);
    expect(sql).toContain('check (public.post_thumbnail_tags_valid(tags))');
    expect(sql).toContain(`check (source in (${quoted(THUMBNAIL_TAG_SOURCES)}))`);
  });

  it('never lets an agent write replace owner tags', () => {
    expect(sql).toContain("where t.user_id = excluded.user_id and (excluded.source = 'owner' or t.source = 'agent')");
    expect(sql).toContain("raise exception 'post not found' using errcode = 'PT404'");
  });

  it('answers not found rather than owner set when the stored tags belong to another user', () => {
    expect(sql).toContain('if not found and exists (');
    expect(sql).toContain('where t.scheduled_post_id = p_post_id and t.user_id <> p_user_id');
  });

  it('lets owners read their rows and keeps every write on the service role', () => {
    expect(sql).toContain('for select to authenticated using (auth.uid() = user_id)');
    expect(sql).toContain('revoke all on table public.post_thumbnail_tags from anon, authenticated;');
    expect(sql).toContain(`alter function public.${WRITE_FUNCTION} set statement_timeout = '30s';`);
    for (const role of ['public', 'anon', 'authenticated']) {
      expect(sql).toContain(`revoke execute on function public.${WRITE_FUNCTION} from ${role};`);
    }
    expect(sql).toContain(`grant execute on function public.${WRITE_FUNCTION} to service_role;`);
  });

  it('is in the schema snapshot, the README and the CI behaviour checks', () => {
    const table = snapshot.tables.post_thumbnail_tags;
    expect(table.rls).toBe(true);
    expect(table.columns.map((column) => column.name)).toEqual(['scheduled_post_id', 'user_id', 'tags', 'source', 'updated_at']);
    expect(table.columns.every((column) => column.notNull)).toBe(true);
    expect(Object.keys(table.policies)).toEqual([
      'post_thumbnail_tags_select_own',
      'post_thumbnail_tags_require_active_session',
    ]);
    expect(readme).toContain('| 149 | `migrations/149_post-thumbnail-tags.sql` |');
    expect(ci).toContain('-f scripts/db/check-post-thumbnail-tags.sql');
  });
});
