import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const root = findRepoRoot(import.meta.url);
const MIGRATION_PATH = join(root, 'supabase', 'migrations', '108_api-query-indexes.sql');
const README_PATH = join(root, 'supabase', 'README.md');

const EXPECTED_INDEXES = [
  'scheduled_posts_user_status_slot_at_idx on scheduled_posts (user_id, status, slot_at)',
  'scheduled_posts_user_slot_at_idx on scheduled_posts (user_id, slot_at)',
  'scheduled_posts_schedule_status_user_idx on scheduled_posts (schedule_id, status, user_id)',
  'personas_user_id_idx on personas (user_id)',
  'schedules_user_created_idx on schedules (user_id, created_at desc)',
  'social_accounts_provider_expires_idx on social_accounts (provider, token_expires_at, id)',
  'user_api_keys_key_hash_idx on user_api_keys (key_hash)',
  'user_api_keys_user_created_idx on user_api_keys (user_id, created_at desc)',
  'post_metrics_user_window_collected_idx on post_metrics (user_id, metrics_window, collected_at desc)',
  'post_metrics_user_provider_account_external_idx on post_metrics (user_id, provider, account_id, external_id)',
  'post_metrics_daily_user_collected_idx on post_metrics_daily (user_id, collected_at desc)',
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

describe('migration 108 api query indexes', () => {
  it('creates exactly the eleven per-user API lookup indexes', () => {
    expect(existsSync(MIGRATION_PATH)).toBe(true);
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(createdIndexes(sql)).toEqual([...EXPECTED_INDEXES].sort());
  });

  it('keeps the api key lookup index partial on revoked_at is null', () => {
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(sql).toContain('on public.user_api_keys (key_hash)\n  where revoked_at is null');
    expect(sql).not.toContain('create index if not exists user_api_keys_key_hash_idx\n  on public.user_api_keys (key_hash);');
    expect(sql).toContain('create index if not exists user_api_keys_key_hash_idx');
    expect(sql).toContain('where revoked_at is null');
    const statements = sql.replace(/^--.*$/gm, '');
    expect(statements).not.toMatch(/concurrently/i);
    expect(sql).toContain('create index if not exists');
  });

  it('deduplicates against the indexes the chain already carries', () => {
    const sql = readFileSync(MIGRATION_PATH, 'utf8');
    expect(sql).not.toContain('scheduled_posts_status_slot_at_idx');
    expect(sql).not.toContain('scheduled_posts_status_published_at_idx');
    expect(sql).not.toContain('scheduled_post_progress_history_post_id_idx');
    expect(sql).not.toContain('post_metrics_user_id_idx');
    expect(sql).not.toContain('post_metrics_daily_user_date_idx');
    expect(sql).not.toContain('scheduled_posts_publish_not_before_idx');
  });

  it('lists migration 108 in the supabase README', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readme).toContain('| 108 |');
    expect(readme).toContain('108_api-query-indexes.sql');
    expect(readme).toContain('migration-108-api-query-indexes.node.test.ts');
  });
});
