import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

interface Snapshot {
  tables: Record<string, unknown>;
}

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/170_remove-api-key-persona-scope.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase/schema.snapshot.json'), 'utf8')) as Snapshot;
const readme = readFileSync(join(root, 'supabase/README.md'), 'utf8');

describe('remove api key persona scope migration', () => {
  it('drops the persona grant function', () => {
    expect(migration).toContain('drop function if exists public.grant_created_persona_to_api_key(uuid, uuid, uuid);');
  });

  it('drops the key persona scope column', () => {
    expect(migration).toContain('alter table public.user_api_keys drop column if exists persona_ids;');
  });

  it('is listed in the supabase README', () => {
    expect(readme).toContain('`migrations/170_remove-api-key-persona-scope.sql`');
  });
});

describe('schema after removing the persona scope', () => {
  it('has no persona scope column or publishing mode on user_api_keys', () => {
    const keys = snapshot.tables.user_api_keys as { columns: { name: string }[] };
    const columns = keys.columns.map((column) => column.name);
    expect(columns).not.toContain('persona_ids');
    expect(columns).not.toContain('approval_mode');
  });

  it('has no per-persona permission table', () => {
    expect(snapshot.tables.api_key_persona_permissions).toBeUndefined();
  });
});
