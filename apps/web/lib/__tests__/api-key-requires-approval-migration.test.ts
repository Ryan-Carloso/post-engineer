import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';

interface Snapshot {
  tables: Record<
    string,
    { columns: { name: string; type: string; default: string | null; notNull: boolean }[] }
  >;
}

const root = findRepoRoot(import.meta.url);
const migration = readFileSync(join(root, 'supabase/migrations/116_api-key-requires-approval.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase/schema.snapshot.json'), 'utf8')) as Snapshot;
const readme = readFileSync(join(root, 'supabase/README.md'), 'utf8');

describe('api_key_persona_permissions.requires_approval migration', () => {
  it('adds the column idempotently and defaults new grants to approval', () => {
    expect(migration).toContain('add column if not exists requires_approval boolean;');
    expect(migration).toContain('alter column requires_approval set default true;');
    expect(migration).toContain('alter column requires_approval set not null;');
  });

  it('backfills from the old publish-scope meaning so behavior is preserved', () => {
    expect(migration).toContain("set requires_approval = not ('publish' = any (scopes))");
    expect(migration).toContain('where requires_approval is null;');
  });

  it('is recorded in the schema snapshot as a non-null boolean defaulting to true', () => {
    const column = snapshot.tables.api_key_persona_permissions.columns.find(
      (entry) => entry.name === 'requires_approval',
    );
    expect(column).toEqual({ name: 'requires_approval', type: 'boolean', default: 'true', notNull: true });
  });

  it('is listed in the supabase README', () => {
    expect(readme).toContain('`migrations/116_api-key-requires-approval.sql`');
  });
});
