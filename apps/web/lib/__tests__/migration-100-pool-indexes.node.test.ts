import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const MIGRATION_PATH = join(root, 'supabase', 'migrations', '100_pool-prevention-indexes.sql');
const README_PATH = join(root, 'supabase', 'README.md');

const EXPECTED_INDEXES = [
  'scheduled_posts_status_published_at_idx on scheduled_posts (status, published_at)',
  'scheduled_posts_status_slot_at_idx on scheduled_posts (status, slot_at)',
  'social_accounts_user_provider_account_idx on social_accounts (user_id, provider, provider_account_id)',
];

function createdIndexes(sql: string): string[] {
  const found: string[] = [];
  const re =
    /create\s+index\s+if\s+not\s+exists\s+([a-z_][a-z0-9_]*)\s+on\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/gi;
  for (const match of sql.matchAll(re)) {
    const name = (match[1] ?? '').toLowerCase();
    const table = (match[2] ?? '').toLowerCase();
    const cols = (match[3] ?? '')
      .split(',')
      .map((col) => col.trim().toLowerCase())
      .join(', ');
    found.push(`${name} on ${table} (${cols})`);
  }
  return found.sort();
}

describe('migration 100 pool prevention indexes', () => {
  it('creates exactly the three scheduler and account lookup indexes', () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(createdIndexes(sql)).toEqual([...EXPECTED_INDEXES].sort());
  });

  it('lists migration 100 in the supabase README', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readme).toContain('| 100 |');
    expect(readme).toContain('100_pool-prevention-indexes.sql');
  });
});
