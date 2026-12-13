import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

interface Snapshot {
  tables: Record<string, unknown>;
}

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/117_api-key-persona-scope-only.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase/schema.snapshot.json'), 'utf8')) as Snapshot;
const readme = readFileSync(join(root, 'supabase/README.md'), 'utf8');

describe('api key persona scope only migration', () => {
  it('drops the per-persona permission table', () => {
    expect(migration).toContain('drop table if exists public.api_key_persona_permissions;');
  });

  it('keeps the persona grant but stops copying scopes', () => {
    expect(migration).toContain('create or replace function public.grant_created_persona_to_api_key(');
    expect(migration).toContain('set persona_ids = array_append(key.persona_ids, p_persona_id)');
    expect(migration).not.toContain('insert into public.api_key_persona_permissions');
  });

  it('keeps the stricter per-persona approval hold before dropping the table', () => {
    expect(migration).toContain("set approval_mode = 'approval'");
    expect(migration).toContain('permission.requires_approval');
    expect(migration).toContain("not ('scripts:create' = any (permission.scopes))");
    expect(migration).toContain("not ('videos:upload' = any (permission.scopes))");
    expect(migration).toContain("not ('approve' = any (permission.scopes))");
    expect(migration).toContain("not ('schedule' = any (permission.scopes))");
    expect(migration).toContain("not ('publish' = any (permission.scopes))");
    expect(migration.indexOf("set approval_mode = 'approval'")).toBeLessThan(
      migration.indexOf('drop table if exists public.api_key_persona_permissions;'),
    );
  });

  it('leaves an unrestricted key unrestricted when a persona is created', () => {
    expect(migration).toContain('and key.persona_ids is not null');
  });
});

describe('schema after the persona-scope migration', () => {
  it('has no per-persona permission table', () => {
    expect(snapshot.tables.api_key_persona_permissions).toBeUndefined();
  });

  it('keeps the key scope and no publishing mode', () => {
    const keys = snapshot.tables.user_api_keys as { columns: { name: string }[] };
    const columns = keys.columns.map((column) => column.name);
    expect(columns).toEqual(expect.arrayContaining(['persona_ids']));
    expect(columns).not.toContain('approval_mode');
  });

  it('is listed in the supabase README', () => {
    expect(readme).toContain('`migrations/117_api-key-persona-scope-only.sql`');
  });
});
