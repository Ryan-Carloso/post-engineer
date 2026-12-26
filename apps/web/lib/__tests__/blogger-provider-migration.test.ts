import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { ACCOUNT_PROVIDERS, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';

const repoRoot = findRepoRoot(import.meta.url);
const sql = readFileSync(join(repoRoot, 'supabase', 'migrations', '157_blogger-provider.sql'), 'utf8');
const readme = readFileSync(join(repoRoot, 'supabase', 'README.md'), 'utf8');
const snapshot = JSON.parse(readFileSync(join(repoRoot, 'supabase', 'schema.snapshot.json'), 'utf8')) as {
  tables: Record<string, { columns: Array<{ name: string; type: string; default: string | null; notNull: boolean }>; constraints: Record<string, string> }>;
};
const databaseTypes = readFileSync(join(repoRoot, 'apps', 'web', 'lib', 'supabase', 'database.gen.ts'), 'utf8');
const schemaExpectations = readFileSync(
  join(repoRoot, 'apps', 'web', 'lib', 'schema-expectations.gen.ts'),
  'utf8',
);

function providerList(constraint: string): string[] {
  const start = sql.indexOf(`add constraint ${constraint}`);
  expect(start, `${constraint} must be added`).toBeGreaterThanOrEqual(0);
  const match = /check \(provider = any \(array\[([^\]]*)\]\)\)/.exec(sql.slice(start));
  if (match === null) throw new Error(`${constraint} must declare a provider list`);
  return [...match[1].matchAll(/'([^']*)'::text/g)].map((entry) => entry[1]);
}

function functionBody(name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} must be recreated`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf('$$;', start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('supabase/migrations/157_blogger-provider.sql', () => {
  it('adds the schedules blogger account column with an empty default', () => {
    expect(sql).toContain("add column if not exists blogger_account_ids text[] not null default '{}'");
  });

  it('adds the encrypted Blogger pending-selection columns to oauth_states', () => {
    expect(sql).toContain('add column if not exists pending_tokens text');
    expect(sql).toContain('add column if not exists pending_blogs jsonb');
  });

  it.each([
    'social_accounts_provider_check',
    'post_metrics_provider_check',
    'post_metrics_daily_provider_check',
    'scheduled_posts_media_kind_check',
    'scheduled_posts_media_ref_check',
  ])('drops %s before re-adding it', (constraint) => {
    const dropAt = sql.indexOf(`drop constraint if exists ${constraint}`);
    const addAt = sql.indexOf(`add constraint ${constraint}`);
    expect(dropAt).toBeGreaterThanOrEqual(0);
    expect(dropAt).toBeLessThan(addAt);
  });

  it('social_accounts allows blogger and preserves kick', () => {
    expect(providerList('social_accounts_provider_check').sort()).toEqual([
      ...ACCOUNT_PROVIDERS.filter((provider) => provider !== 'tumblr' && provider !== 'devto' && provider !== 'hashnode'),
      'rumble',
    ].sort());
    expect(providerList('social_accounts_provider_check')).toContain('blogger');
    expect(providerList('social_accounts_provider_check')).toContain('kick');
  });

  it.each(['post_metrics_provider_check', 'post_metrics_daily_provider_check'])(
    '%s allows exactly the social providers including blogger',
    (constraint) => {
      expect(providerList(constraint).sort()).toEqual([
        ...SOCIAL_PROVIDERS.filter((provider) => provider !== 'tumblr' && provider !== 'devto' && provider !== 'hashnode'),
        'rumble',
      ].sort());
      expect(providerList(constraint)).toContain('blogger');
    },
  );

  it('allows the text-only media kind with no media reference', () => {
    expect(sql).toContain("check (media_kind is null or media_kind in ('upload', 'image', 'text'))");
    expect(sql).toContain("check (media_kind is null or media_ref is not null or media_kind = 'text')");
  });

  it.each(['claim_publish_slot', 'claim_next_publish_slot'])(
    '%s returns wordpress and blogger account ids from schedules',
    (name) => {
      const body = functionBody(name);
      expect(body).toContain("'blogger_account_ids', s.blogger_account_ids");
      expect(body).toContain("'wordpress_account_ids', s.wordpress_account_ids");
      expect(body).toContain("'telegram_account_ids', s.telegram_account_ids");
      expect(body).toContain("'youtube_account_ids', s.youtube_account_ids");
      expect(body).toContain('set search_path = public');
    },
  );

  it('keeps statement timeouts on both claim functions', () => {
    expect(sql).toContain("alter function public.claim_next_publish_slot(timestamptz, interval) set statement_timeout = '30s'");
    expect(sql).toContain("alter function public.claim_publish_slot(uuid, bigint, timestamptz, interval) set statement_timeout = '30s'");
  });

  it('lists migration 157 in supabase/README.md', () => {
    expect(readme).toContain('| 157 | `migrations/157_blogger-provider.sql` |');
    expect(readme).toContain('blogger_account_ids');
    expect(readme).toContain('pending_tokens');
    expect(readme).toContain('pending_blogs');
  });

  it('updates the schema snapshot with the Blogger columns, checks and constraints', () => {
    expect(snapshot.tables.schedules.columns).toContainEqual({
      name: 'blogger_account_ids',
      type: 'text[]',
      default: "'{}'::text[]",
      notNull: true,
    });
    expect(snapshot.tables.oauth_states.columns).toContainEqual({
      name: 'pending_tokens',
      type: 'text',
      default: null,
      notNull: false,
    });
    expect(snapshot.tables.oauth_states.columns).toContainEqual({
      name: 'pending_blogs',
      type: 'jsonb',
      default: null,
      notNull: false,
    });
    expect(snapshot.tables.social_accounts.constraints.social_accounts_provider_check).toContain("'blogger'::text");
    expect(snapshot.tables.social_accounts.constraints.social_accounts_provider_check).toContain("'kick'::text");
    expect(snapshot.tables.post_metrics.constraints.post_metrics_provider_check).toContain("'blogger'::text");
    expect(snapshot.tables.post_metrics_daily.constraints.post_metrics_daily_provider_check).toContain("'blogger'::text");
    expect(snapshot.tables.scheduled_posts.constraints.scheduled_posts_media_kind_check).toContain("'text'::text");
    expect(snapshot.tables.scheduled_posts.constraints.scheduled_posts_media_ref_check).toContain("media_kind = 'text'::text");
  });

  it('regenerates the database types and schema expectations with the Blogger additions', () => {
    expect(databaseTypes).toContain('blogger_account_ids: string[];');
    expect(databaseTypes).toContain('pending_tokens: string | null;');
    expect(databaseTypes).toContain('pending_blogs: Json | null;');
    expect(schemaExpectations).toContain("oauth_states: ['code_verifier', 'encrypted_context', 'pending_blogs', 'pending_tokens']");
    expect(schemaExpectations).toContain("'blogger_account_ids'");
  });
});
