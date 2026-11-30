import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const MIGRATION_PATH = join(root, 'supabase', 'migrations', '102_pool-statement-timeout.sql');
const README_PATH = join(root, 'supabase', 'README.md');

const EXPECTED_FUNCTIONS = [
  'claim_next_publish_slot(timestamptz, interval)',
  'expire_inactive_ready_slots(timestamptz, integer)',
  'find_post_metrics_daily_due(timestamptz, integer)',
  'find_post_metrics_due(timestamptz, integer)',
  'try_acquire_scheduler_lease(text, integer, text)',
];

function cappedFunctions(sql: string): string[] {
  const found: string[] = [];
  const re =
    /alter\s+function\s+public\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)\s*set\s+statement_timeout\s*=\s*'30s'/gi;
  for (const match of sql.matchAll(re)) {
    const name = (match[1] ?? '').toLowerCase();
    const args = (match[2] ?? '').replace(/\s+/g, ' ').trim();
    found.push(`${name}(${args})`);
  }
  return found.sort();
}

describe('migration 102 pool statement timeout', () => {
  it('caps the five scheduler RPCs at a 30s statement timeout and nothing else', () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(cappedFunctions(sql)).toEqual([...EXPECTED_FUNCTIONS].sort());
  });

  it('lists migration 102 in the supabase README', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readme).toContain('| 102 |');
    expect(readme).toContain('102_pool-statement-timeout.sql');
  });
});
