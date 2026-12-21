import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { REQUIRED_COLUMNS } from '@/lib/schema-expectations.gen';

const root = findRepoRoot(import.meta.url);
const sql = readFileSync(join(root, 'supabase', 'migrations', '160_hashnode-provider.sql'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(root, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, {
    columns: Array<{ name: string; type: string; default: string | null; notNull: boolean }>;
    constraints: Record<string, string>;
  }>;
};
const databaseGen = readFileSync(join(root, 'apps/web/lib/supabase/database.gen.ts'), 'utf8');
const readme = readFileSync(join(root, 'supabase', 'README.md'), 'utf8');

const PROVIDERS_WITH_HASHNODE = [
  'youtube',
  'instagram',
  'bluesky',
  'linkedin',
  'threads',
  'facebook',
  'pinterest',
  '3speak',
  'rumble',
  'fanvue',
  'telegram',
  'tumblr',
  'ghost',
  'wordpress',
  'blogger',
  'mastodon',
  'devto',
  'hashnode',
];
const ACCOUNT_PROVIDERS_WITH_HASHNODE = [...PROVIDERS_WITH_HASHNODE, 'kick'];

function checkProviders(constraint: string): string[] {
  const start = sql.indexOf(`add constraint ${constraint}`);
  expect(start, `${constraint} must be added`).toBeGreaterThanOrEqual(0);
  const match = /check \(provider in \(([^)]*)\)\)/.exec(sql.slice(start));
  if (match === null) throw new Error(`${constraint} must declare a provider list`);
  return match[1].split(',').map((entry) => entry.trim().replace(/^'|'$/g, ''));
}

function functionBody(name: string): string {
  const start = sql.indexOf(`function public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('as $$', start);
  return sql.slice(start, sql.indexOf('$$;', end + 5));
}

describe('supabase/migrations/160_hashnode-provider.sql', () => {
  it('adds the schedules hashnode account column with an empty default', () => {
    expect(sql).toContain("add column if not exists hashnode_account_ids text[] not null default '{}'");
  });

  it.each([
    'social_accounts_provider_check',
    'post_metrics_provider_check',
    'post_metrics_daily_provider_check',
  ])('drops %s before re-adding it', (constraint) => {
    const dropAt = sql.indexOf(`drop constraint if exists ${constraint}`);
    const addAt = sql.indexOf(`add constraint ${constraint}`);
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(dropAt).toBeLessThan(addAt);
  });

  it('keeps kick and adds hashnode to the social accounts provider check', () => {
    expect(checkProviders('social_accounts_provider_check')).toEqual(ACCOUNT_PROVIDERS_WITH_HASHNODE);
    expect(checkProviders('social_accounts_provider_check')).toContain('kick');
    expect(ACCOUNT_PROVIDERS).toContain('hashnode');
    expect(ACCOUNT_PROVIDERS).toContain('kick');
  });

  it.each(['post_metrics_provider_check', 'post_metrics_daily_provider_check'])(
    '%s allows exactly the measured providers plus hashnode (no kick)',
    (constraint) => {
      expect(checkProviders(constraint)).toEqual(PROVIDERS_WITH_HASHNODE);
      expect(checkProviders(constraint)).not.toContain('kick');
      expect(SOCIAL_PROVIDERS).toContain('hashnode');
      expect(SOCIAL_PROVIDERS).not.toContain('kick');
    },
  );

  it.each(['claim_publish_slot', 'claim_next_publish_slot'])(
    '%s is recreated with the hashnode account ids in the schedule payload and keeps the 30s timeout',
    (name) => {
      const body = functionBody(name);
      expect(body).toContain("'devto_account_ids', s.devto_account_ids");
      expect(body).toContain("'hashnode_account_ids', s.hashnode_account_ids");
      expect(body).toContain("'telegram_account_ids', s.telegram_account_ids");
      expect(body).toContain("'tumblr_account_ids', s.tumblr_account_ids");
      expect(body).toContain("'wordpress_account_ids', s.wordpress_account_ids");
      expect(sql).toContain(`alter function public.${name}(`);
      expect(sql).toContain("set statement_timeout = '30s'");
    },
  );

  it('does not edit historical migrations or create tables', () => {
    expect(sql).not.toContain('create table');
  });

  it('records the column and provider checks in the schema snapshot', () => {
    const schedules = snapshot.tables.schedules;
    expect(schedules.columns.find((column) => column.name === 'hashnode_account_ids')).toMatchObject({
      type: 'text[]',
      default: "'{}'::text[]",
      notNull: true,
    });
    expect(snapshot.tables.social_accounts.constraints.social_accounts_provider_check).toContain("'hashnode'::text");
    expect(snapshot.tables.social_accounts.constraints.social_accounts_provider_check).toContain("'kick'::text");
    expect(snapshot.tables.post_metrics.constraints.post_metrics_provider_check).toContain("'hashnode'::text");
    expect(snapshot.tables.post_metrics_daily.constraints.post_metrics_daily_provider_check).toContain("'hashnode'::text");
  });

  it('updates the generated database types and required columns', () => {
    expect(REQUIRED_COLUMNS.schedules).toContain('hashnode_account_ids');
    expect(databaseGen).toContain('hashnode_account_ids: string[]');
    expect(databaseGen).toContain("'telegram' | 'tumblr' | 'ghost' | 'wordpress' | 'blogger' | 'mastodon' | 'devto' | 'hashnode' | 'kick'");
  });

  it('lists migration 160 in the supabase README', () => {
    expect(readme).toContain('| 160 | `migrations/160_hashnode-provider.sql` |');
  });
});
