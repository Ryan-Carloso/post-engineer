import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '184_persona-name-length.sql'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');

describe('supabase/migrations/184_persona-name-length.sql', () => {
  it('caps personas.name at 100 characters and can run twice', () => {
    expect(sql).toContain("conname = 'personas_name_length_check'");
    expect(sql).toContain('add constraint personas_name_length_check');
    expect(sql).toContain('check (char_length(name) <= 100) not valid');
  });

  it('validates the constraint only when existing rows fit the cap', () => {
    expect(sql).toContain('where char_length(name) > 100');
    expect(sql).toContain('validate constraint personas_name_length_check');
  });

  it('is listed in supabase/README.md', () => {
    expect(readme).toContain('migrations/184_persona-name-length.sql');
  });
});
