import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '193_prompt-versions-trim.sql'), 'utf8');

describe('supabase/migrations/193_prompt-versions-trim.sql', () => {
  it('skips versions locked by a write in progress in the trim and in the one-time orphan delete', () => {
    expect(sql.match(/for update skip locked/g)).toHaveLength(2);
    const orphanDelete = sql.slice(sql.lastIndexOf('delete from public.prompt_versions'));
    expect(orphanDelete).toContain('for update skip locked');
    expect(orphanDelete).toContain('prompt_id is null');
  });

  it('changes no column, constraint or policy, so the schema snapshot stays as it is', () => {
    expect(sql).not.toMatch(/add column|drop column|add constraint|create policy|enable row level security/i);
  });
});
