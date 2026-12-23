import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase', 'migrations', '161_prompt-ref.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { columns: { name: string }[] }>;
};
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');

describe('prompt ref migration', () => {
  it('adds prompt_ref to scheduled_posts, video_scripts and post_metrics', () => {
    expect(migration).toContain('alter table public.scheduled_posts add column if not exists prompt_ref text;');
    expect(migration).toContain('alter table public.video_scripts add column if not exists prompt_ref text;');
    expect(migration).toContain('alter table public.post_metrics add column if not exists prompt_ref text;');
    for (const table of ['scheduled_posts', 'video_scripts', 'post_metrics']) {
      expect(snapshot.tables[table]?.columns.map((column) => column.name)).toContain('prompt_ref');
    }
  });

  it('backfills legacy rows and copies the post reference into post_metrics', () => {
    expect(migration).toContain("'legacy:' || prompt_version_id::text");
    expect(migration).toContain('post_metrics_set_prompt_ref');
    expect(migration).toContain('before insert on public.post_metrics');
  });

  it('is listed in supabase/README.md', () => {
    expect(readme).toContain('migrations/161_prompt-ref.sql');
  });
});
